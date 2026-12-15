package com.cannibalization.back.analytics;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

@Service
public class PortfolioAnalyticsService {

    private final PortfolioAnalyticsDao dao;

    public PortfolioAnalyticsService(PortfolioAnalyticsDao dao) {
        this.dao = dao;
    }

    public enum Product {
        DMS("ДМС"),
        ACCIDENT("Страхование от несчастных случаев");

        private final String title;

        Product(String title) {
            this.title = title;
        }

        public static Product parse(String value) {
            try {
                return valueOf(Objects.requireNonNullElse(value, "DMS").toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw new IllegalArgumentException("Доступные исходные продукты: DMS, ACCIDENT");
            }
        }

        public String title() { return title; }
    }

    public enum Assignment {
        ALL, PUSH, CONTROL;

        public static Assignment parse(String value) {
            try {
                return valueOf(Objects.requireNonNullElse(value, "ALL").toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw new IllegalArgumentException("Доступные назначения: ALL, PUSH, CONTROL");
            }
        }
    }

    public enum Dimension {
        SEGMENT, AGE, TENURE, REGION;

        public static Dimension parse(String value) {
            try {
                return valueOf(Objects.requireNonNullElse(value, "SEGMENT").toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw new IllegalArgumentException("Доступные разрезы: SEGMENT, AGE, TENURE, REGION");
            }
        }

    }

    public record Filter(UUID audienceId, Product source, Assignment assignment, LocalDate from, LocalDate to, String segment) {
        public Filter {
            Objects.requireNonNull(audienceId, "Не указана аудитория");
            if (from != null && to != null && from.isAfter(to)) {
                throw new IllegalArgumentException("Начальная дата позже конечной");
            }
            if (segment != null && segment.length() > 100) {
                throw new IllegalArgumentException("Слишком длинное название сегмента");
            }
        }
    }

    public record AudienceInfo(String audienceId, long inputClients, long foundClients, long missingClients) {}
    public record ProductOption(String code, String label, String role, String explanation) {}
    public record Group(String status, long clients, long observed, long buyers, Double conversion) {}
    public record Overview(long clients, long observed, long buyers, Double conversion,
                           long withProduct, long withoutProduct, long unknownProduct,
                           Double differencePp, List<Group> groups) {}
    public record TrendPoint(String month, String status, long clients, long observed, long buyers, Double conversion) {}
    public record SegmentPoint(String label, String status, long clients, long observed, long buyers, Double conversion) {}
    public record MatrixCell(Boolean dms, Boolean accident, long clients, long observed, long buyers, Double conversion) {}
    public record Alternative(String code, String label, long exposed, long exposedObserved,
                              long exposedBuyers, Double exposedConversion, long other,
                              long otherObserved, long otherBuyers, Double otherConversion,
                              Double differencePp) {}
    public record ScenarioPoint(String code, String label, long clients, long buyers, Double conversion) {}
    public record Scenarios(boolean available, long clients, List<ScenarioPoint> values, String note) {}
    public record Passport(String periodStart, String periodEnd, long snapshots,
                           long observedOutcomes, boolean scenariosLoaded, String unit,
                           String source, String target, String interpretation) {}
    public record Decision(String headline, String observation, String nextStep, String limitation) {}
    public record Dashboard(AudienceInfo audience, String source, String sourceLabel, String targetLabel, Assignment assignment,
                            Overview overview, List<TrendPoint> trends, List<SegmentPoint> segments,
                            List<MatrixCell> matrix, List<Alternative> alternatives,
                            Scenarios scenarios, Passport passport, Decision decision) {}
    public record Episode(String clientId, String asOfAt, Integer age, String segment,
                          Boolean activeDms, Boolean activeAccident, Integer activePolicies,
                          Integer daysSinceDmsPurchase, Integer daysSinceDmsPush,
                          Integer daysSinceOncoPush, Integer oncoPushes30d,
                          Integer allPushes7d, String previousPushProduct,
                          Boolean previousDmsPush14d, Boolean control,
                          Boolean purchased30d, String observationNote) {}

    private static Double rate(long buyers, long observed) {
        return observed == 0 ? null : (double) buyers / observed;
    }

    private static Double pp(Double left, Double right) {
        return left == null || right == null ? null : (left - right) * 100.0;
    }

    public List<ProductOption> products() {
        return List.of(
                new ProductOption("DMS", "ДМС", "SOURCE", "Действующий полис на дату среза"),
                new ProductOption("ACCIDENT", "Страхование от НС", "SOURCE", "Действующий полис на дату среза"),
                new ProductOption("ONCO", "Онкострахование", "TARGET", "Покупка в течение 30 дней после T0")
        );
    }

    public Dashboard dashboard(Filter filter, Dimension dimension) {
        var selectedAudience = audience(filter.audienceId());
        var overview = overview(filter);
        var scenarios = scenarios(filter);
        return new Dashboard(
                selectedAudience, filter.source().name(), filter.source().title(), "Онкострахование", filter.assignment(),
                overview, dynamics(filter), segments(filter, dimension), matrix(filter),
                alternatives(filter), scenarios, passport(filter, scenarios.available()), decision(filter, overview)
        );
    }

    public List<AudienceInfo> audiences() {
        return dao.audiences();
    }

    private AudienceInfo audience(UUID audienceId) {
        var result = dao.audience(audienceId);
        if (result == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Аудитория не найдена");
        }
        return result;
    }

    public List<TrendPoint> dynamics(Filter f) {
        return dao.dynamics(f);
    }

    public List<SegmentPoint> segments(Filter f, Dimension dimension) {
        return dao.segments(f, dimension);
    }

    public List<MatrixCell> matrix(Filter f) {
        return dao.matrix(f);
    }

    public List<Alternative> alternatives(Filter f) {
        return dao.alternatives(f);
    }

    public Scenarios scenarios(Filter filter) {
        if (filter.source() != Product.DMS) {
            return new Scenarios(false, 0, List.of(),
                    "Альтернативные сценарии генератора заданы для ДМС и онкострахования.");
        }
        if (!dao.hasScenarioData()) {
            return new Scenarios(false, 0, List.of(),
                    "Сценарные исходы ещё не загружены в PostgreSQL.");
        }

        var counts = dao.scenarioCounts(filter);
        if (counts == null || counts.clients() == 0) {
            return new Scenarios(false, 0, List.of(),
                    "Нет сценарных записей для выбранных фильтров.");
        }

        long n = counts.clients();
        var points = List.of(
                new ScenarioPoint("NEUTRAL", "Базовый", n,
                        counts.neutralBuyers(), rate(counts.neutralBuyers(), n)),
                new ScenarioPoint("SUBSTITUTION", "Замещение", n,
                        counts.substitutionBuyers(), rate(counts.substitutionBuyers(), n)),
                new ScenarioPoint("COMPLEMENTARITY", "Дополнение", n,
                        counts.complementarityBuyers(), rate(counts.complementarityBuyers(), n))
        );
        return new Scenarios(true, n, points,
                "Альтернативные исходы синтетического генератора, не оценка причинного влияния в банке.");
    }

    public Passport passport(Filter f, boolean scenariosLoaded) {
        return dao.passport(f, scenariosLoaded);
    }

    public Episode episode(UUID audienceId, String clientId) {
        audience(audienceId);
        if (clientId == null || clientId.isBlank() || clientId.length() > 100) {
            throw new IllegalArgumentException("Некорректный ID клиента");
        }
        return dao.episode(audienceId, clientId);
    }

    public Overview overview(Filter f) {
        var rows = dao.groups(f);

        long clients = 0, observed = 0, buyers = 0;
        long with = 0, without = 0, unknown = 0;
        Double withRate = null, withoutRate = null;
        for (var row : rows) {
            clients += row.clients(); observed += row.observed(); buyers += row.buyers();
            switch (row.status()) {
                case "WITH" -> { with += row.clients(); withRate = row.conversion(); }
                case "WITHOUT" -> { without += row.clients(); withoutRate = row.conversion(); }
                default -> unknown += row.clients();
            }
        }
        return new Overview(clients, observed, buyers, rate(buyers, observed),
                with, without, unknown, pp(withRate, withoutRate), List.copyOf(rows));
    }

    public Decision decision(Filter f, Overview o) {
        String product = f.source().title();
        var yes = o.groups().stream().filter(g -> g.status().equals("WITH")).findFirst();
        var no = o.groups().stream().filter(g -> g.status().equals("WITHOUT")).findFirst();
        if (yes.isEmpty() || no.isEmpty() || yes.get().observed() < 30 || no.get().observed() < 30) {
            return new Decision("Недостаточно данных", "В одной из групп менее 30 наблюдений или нет исходов.",
                    "Изменить фильтры или выбрать более крупную аудиторию.",
                    "По такой выборке нельзя оценить связь между продуктами.");
        }
        String comparison = o.differencePp() != null && o.differencePp() < 0 ? "ниже, чем" :
                o.differencePp() != null && o.differencePp() > 0 ? "выше, чем" : "такая же, как";
        String statement = "Наблюдаемая доля покупок онкострахования у клиентов с «" + product
                + "» " + comparison + " у клиентов без этого продукта.";
        return new Decision("Гипотеза для проверки", statement,
                "Проверить различия по сегментам и истории коммуникаций. Для вывода о замещении нужен эксперимент.",
                "Данные синтетические. Разница конверсий не доказывает влияние продукта.");
    }

}
