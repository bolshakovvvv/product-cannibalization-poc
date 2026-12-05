package com.cannibalization.back.analytics;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

@Service
public class PortfolioAnalyticsService {

    private static final String LATEST = """
            WITH latest AS (
                SELECT DISTINCT ON (s.client_id)
                    s.*,
                    o.is_control,
                    o.purchased_30d,
                    o.dataset_split
                FROM cann_db.client_snapshot s
                LEFT JOIN cann_db.snapshot_outcome o ON o.snapshot_id = s.id
                ORDER BY s.client_id, s.as_of_at DESC, s.id DESC
            )
            """;

    private final JdbcTemplate jdbc;

    public PortfolioAnalyticsService(DataSource dataSource) {
        this.jdbc = new JdbcTemplate(dataSource);
    }

    public enum Product {
        DMS("has_active_dms", "ДМС"),
        ACCIDENT("has_active_accident_policy", "Страхование от несчастных случаев");

        private final String column;
        private final String title;

        Product(String column, String title) {
            this.column = column;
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
        public String column() { return column; }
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

        public String expression() {
            return switch (this) {
                case SEGMENT -> "COALESCE(NULLIF(x.segment, ''), 'Не указан')";
                case REGION -> "COALESCE(NULLIF(x.region, ''), 'Не указан')";
                case AGE -> """
                    CASE WHEN x.age IS NULL THEN 'Нет данных'
                         WHEN x.age < 30 THEN 'До 30 лет'
                         WHEN x.age < 45 THEN '30–44 года'
                         WHEN x.age < 60 THEN '45–59 лет'
                         ELSE '60+ лет' END
                    """;
                case TENURE -> """
                    CASE WHEN x.bank_tenure_months IS NULL THEN 'Нет данных'
                         WHEN x.bank_tenure_months < 12 THEN 'До 1 года'
                         WHEN x.bank_tenure_months < 36 THEN '1–3 года'
                         WHEN x.bank_tenure_months < 60 THEN '3–5 лет'
                         ELSE '5+ лет' END
                    """;
            };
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

    private record Query(String cte, List<Object> args) {}

    private Query filtered(Filter f) {
        var sql = new StringBuilder("""
                WITH audience_clients AS (
                    SELECT DISTINCT m.client_id
                    FROM cann_db.audience_member m
                    WHERE m.audience_id = ?
                ), latest AS (
                    SELECT DISTINCT ON (s.client_id)
                        s.*, o.is_control, o.purchased_30d, o.dataset_split
                    FROM audience_clients a
                    JOIN cann_db.client_snapshot s ON s.client_id = a.client_id
                    LEFT JOIN cann_db.snapshot_outcome o ON o.snapshot_id = s.id
                    ORDER BY s.client_id, s.as_of_at DESC, s.id DESC
                ), filtered AS (
                    SELECT * FROM latest x WHERE TRUE
                """);
        var args = new ArrayList<Object>();
        args.add(f.audienceId());
        if (f.from() != null) {
            sql.append(" AND (x.as_of_at AT TIME ZONE 'UTC') >= ? ");
            args.add(Timestamp.valueOf(f.from().atStartOfDay()));
        }
        if (f.to() != null) {
            sql.append(" AND (x.as_of_at AT TIME ZONE 'UTC') < ? ");
            args.add(Timestamp.valueOf(f.to().plusDays(1).atStartOfDay()));
        }
        if (f.segment() != null && !f.segment().isBlank()) {
            sql.append(" AND x.segment = ? ");
            args.add(f.segment().trim());
        }
        if (f.assignment() == Assignment.PUSH) {
            sql.append(" AND x.is_control IS FALSE ");
        } else if (f.assignment() == Assignment.CONTROL) {
            sql.append(" AND x.is_control IS TRUE ");
        }
        sql.append(") ");
        return new Query(sql.toString(), List.copyOf(args));
    }

    public List<AudienceInfo> audiences() {
        return jdbc.query("""
                WITH known AS (
                    SELECT DISTINCT client_id FROM cann_db.client_snapshot
                )
                SELECT a.id::text AS audience_id,
                       COUNT(m.id) AS input_clients,
                       COUNT(k.client_id) AS found_clients
                FROM cann_db.audience a
                LEFT JOIN cann_db.audience_member m ON m.audience_id = a.id
                LEFT JOIN known k ON k.client_id = m.client_id
                GROUP BY a.id
                ORDER BY a.id
                """, (rs, i) -> {
            long total = rs.getLong("input_clients");
            long found = rs.getLong("found_clients");
            return new AudienceInfo(rs.getString("audience_id"), total, found, total - found);
        });
    }

    private AudienceInfo audience(UUID audienceId) {
        var rows = jdbc.query("""
                SELECT a.id::text AS audience_id,
                       COUNT(m.id) AS input_clients,
                       COUNT(m.id) FILTER (
                           WHERE EXISTS (
                               SELECT 1 FROM cann_db.client_snapshot s
                               WHERE s.client_id = m.client_id
                           )
                       ) AS found_clients
                FROM cann_db.audience a
                LEFT JOIN cann_db.audience_member m ON m.audience_id = a.id
                WHERE a.id = ?
                GROUP BY a.id
                """, (rs, i) -> {
            long total = rs.getLong("input_clients");
            long found = rs.getLong("found_clients");
            return new AudienceInfo(rs.getString("audience_id"), total, found, total - found);
        }, audienceId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Аудитория не найдена");
        }
        return rows.getFirst();
    }

    private static Double rate(long buyers, long observed) {
        return observed == 0 ? null : (double) buyers / observed;
    }

    private static Double pp(Double left, Double right) {
        return left == null || right == null ? null : (left - right) * 100.0;
    }

    private static String status(Boolean value) {
        return value == null ? "UNKNOWN" : value ? "WITH" : "WITHOUT";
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

    public Overview overview(Filter f) {
        var q = filtered(f);
        var rows = jdbc.query(q.cte() + """
                SELECT x.%s AS source_flag,
                       COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       COUNT(*) FILTER (WHERE x.purchased_30d IS TRUE) AS buyers
                FROM filtered x
                GROUP BY 1
                """.formatted(f.source().column()), (rs, i) -> {
            Boolean flag = rs.getObject("source_flag", Boolean.class);
            long observed = rs.getLong("observed");
            long buyers = rs.getLong("buyers");
            return new Group(status(flag), rs.getLong("clients"), observed, buyers, rate(buyers, observed));
        }, q.args().toArray());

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

    public List<TrendPoint> dynamics(Filter f) {
        var q = filtered(f);
        return jdbc.query(q.cte() + """
                SELECT TO_CHAR(DATE_TRUNC('month', x.as_of_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
                       x.%s AS source_flag,
                       COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       COUNT(*) FILTER (WHERE x.purchased_30d IS TRUE) AS buyers
                FROM filtered x
                GROUP BY 1, 2
                ORDER BY 1, 2 NULLS LAST
                """.formatted(f.source().column()), (rs, i) -> {
            long observed = rs.getLong("observed"), buyers = rs.getLong("buyers");
            return new TrendPoint(rs.getString("month"), status(rs.getObject("source_flag", Boolean.class)),
                    rs.getLong("clients"), observed, buyers, rate(buyers, observed));
        }, q.args().toArray());
    }

    public List<SegmentPoint> segments(Filter f, Dimension dimension) {
        var q = filtered(f);
        return jdbc.query(q.cte() + """
                SELECT %s AS label,
                       x.%s AS source_flag,
                       COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       COUNT(*) FILTER (WHERE x.purchased_30d IS TRUE) AS buyers
                FROM filtered x
                GROUP BY 1, 2
                ORDER BY 1, 2 NULLS LAST
                """.formatted(dimension.expression(), f.source().column()), (rs, i) -> {
            long observed = rs.getLong("observed"), buyers = rs.getLong("buyers");
            return new SegmentPoint(rs.getString("label"), status(rs.getObject("source_flag", Boolean.class)),
                    rs.getLong("clients"), observed, buyers, rate(buyers, observed));
        }, q.args().toArray());
    }

    public List<MatrixCell> matrix(Filter f) {
        var q = filtered(f);
        return jdbc.query(q.cte() + """
                SELECT x.has_active_dms AS dms,
                       x.has_active_accident_policy AS accident,
                       COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       COUNT(*) FILTER (WHERE x.purchased_30d IS TRUE) AS buyers
                FROM filtered x
                GROUP BY 1, 2
                ORDER BY 1 NULLS LAST, 2 NULLS LAST
                """, (rs, i) -> {
            long observed = rs.getLong("observed"), buyers = rs.getLong("buyers");
            return new MatrixCell(rs.getObject("dms", Boolean.class),
                    rs.getObject("accident", Boolean.class), rs.getLong("clients"),
                    observed, buyers, rate(buyers, observed));
        }, q.args().toArray());
    }

    public List<Alternative> alternatives(Filter f) {
        var checks = List.of(
                new String[]{"DMS_PUSH_14D", "Предложение ДМС за 14 дней", "x.had_dms_push_14d"},
                new String[]{"DMS_PURCHASE_90D", "Покупка ДМС за 90 дней", "x.purchased_dms_90d"},
                new String[]{"HIGH_PRESSURE", "Более 3 пушей за 7 дней", "(x.all_product_pushes_7d > 3)"},
                new String[]{"ACCIDENT", "Действующий полис НС", "x.has_active_accident_policy"},
                new String[]{"NO_MEDICAL_SPEND", "Нет медрасходов за 90 дней", "x.no_medical_spend_previous_90d"},
                new String[]{"PAST_ONCO", "Ранее открывал онко-предложение", "x.opened_onco_push_before"}
        );
        var q = filtered(f);
        var result = new ArrayList<Alternative>();
        for (var check : checks) {
            var rows = jdbc.query(q.cte() + """
                    SELECT COUNT(*) FILTER (WHERE (%s) IS TRUE) AS yes_clients,
                           COUNT(x.purchased_30d) FILTER (WHERE (%s) IS TRUE) AS yes_observed,
                           COUNT(*) FILTER (WHERE (%s) IS TRUE AND x.purchased_30d IS TRUE) AS yes_buyers,
                           COUNT(*) FILTER (WHERE (%s) IS FALSE) AS no_clients,
                           COUNT(x.purchased_30d) FILTER (WHERE (%s) IS FALSE) AS no_observed,
                           COUNT(*) FILTER (WHERE (%s) IS FALSE AND x.purchased_30d IS TRUE) AS no_buyers
                    FROM filtered x
                    """.formatted(check[2], check[2], check[2], check[2], check[2], check[2]), (rs, i) -> {
                long yesObs = rs.getLong("yes_observed"), yesBuy = rs.getLong("yes_buyers");
                long noObs = rs.getLong("no_observed"), noBuy = rs.getLong("no_buyers");
                Double yesRate = rate(yesBuy, yesObs), noRate = rate(noBuy, noObs);
                return new Alternative(check[0], check[1], rs.getLong("yes_clients"), yesObs, yesBuy, yesRate,
                        rs.getLong("no_clients"), noObs, noBuy, noRate, pp(yesRate, noRate));
            }, q.args().toArray());
            result.addAll(rows);
        }
        return List.copyOf(result);
    }

    public Scenarios scenarios(Filter f) {
        if (f.source() != Product.DMS) {
            return new Scenarios(false, 0, List.of(), "Альтернативные сценарии генератора заданы для ДМС и онкострахования.");
        }
        Boolean exists = jdbc.queryForObject(
                "SELECT to_regclass('cann_db.product_scenario_outcome') IS NOT NULL", Boolean.class);
        if (!Boolean.TRUE.equals(exists)) {
            return new Scenarios(false, 0, List.of(), "Сценарные исходы ещё не загружены в PostgreSQL.");
        }
        var q = filtered(f);
        var rows = jdbc.query(q.cte() + """
                SELECT COUNT(*) AS clients,
                       COUNT(*) FILTER (WHERE o.neutral IS TRUE) AS neutral_buyers,
                       COUNT(*) FILTER (WHERE o.substitution IS TRUE) AS substitution_buyers,
                       COUNT(*) FILTER (WHERE o.complementarity IS TRUE) AS complementarity_buyers
                FROM filtered x
                JOIN cann_db.product_scenario_outcome o ON o.snapshot_id = x.id
                """, (rs, i) -> {
            long count = rs.getLong("clients");
            var points = List.of(
                    new ScenarioPoint("NEUTRAL", "Базовый", count, rs.getLong("neutral_buyers"), rate(rs.getLong("neutral_buyers"), count)),
                    new ScenarioPoint("SUBSTITUTION", "Замещение", count, rs.getLong("substitution_buyers"), rate(rs.getLong("substitution_buyers"), count)),
                    new ScenarioPoint("COMPLEMENTARITY", "Дополнение", count, rs.getLong("complementarity_buyers"), rate(rs.getLong("complementarity_buyers"), count))
            );
            return new Scenarios(count > 0, count, count > 0 ? points : List.of(),
                    "Альтернативные исходы синтетического генератора, не оценка причинного влияния в банке.");
        }, q.args().toArray());
        return rows.isEmpty() ? new Scenarios(false, 0, List.of(), "Нет сценарных записей для выбранных фильтров.") : rows.getFirst();
    }

    public Passport passport(Filter f, boolean scenariosLoaded) {
        var q = filtered(f);
        return jdbc.query(q.cte() + """
                SELECT COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       TO_CHAR(MIN(x.as_of_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS first_day,
                       TO_CHAR(MAX(x.as_of_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS last_day
                FROM filtered x
                """, (rs, i) -> new Passport(rs.getString("first_day"), rs.getString("last_day"),
                rs.getLong("clients"), rs.getLong("observed"), scenariosLoaded,
                "Один клиент из выбранной аудитории на последний доступный срез", "Синтетические клиентские снимки и исходы",
                "Y_30d — покупка онкострахования", "Наблюдаемые доли и синтетические сценарии; не uplift и не причинная каннибализация"),
                q.args().toArray()).getFirst();
    }

    public Decision decision(Filter f, Overview o) {
        String product = f.source().title();
        var yes = o.groups().stream().filter(g -> g.status().equals("WITH")).findFirst();
        var no = o.groups().stream().filter(g -> g.status().equals("WITHOUT")).findFirst();
        if (yes.isEmpty() || no.isEmpty() || yes.get().observed() < 30 || no.get().observed() < 30) {
            return new Decision("Недостаточно данных для сравнения", "Одна из групп слишком мала или исходы недоступны.",
                    "Проверить фильтры и полноту исходов, затем повторить расчёт.",
                    "Отсутствие наблюдений не означает нулевой эффект.");
        }
        String comparison = o.differencePp() != null && o.differencePp() < 0 ? "ниже, чем" :
                o.differencePp() != null && o.differencePp() > 0 ? "выше, чем" : "такая же, как";
        String statement = "Наблюдаемая доля покупок онкострахования у клиентов с «" + product
                + "» " + comparison + " у клиентов без этого продукта.";
        return new Decision("Гипотеза для проверки", statement,
                "Сравнить группы с учётом периода, клиентских сегментов и истории коммуникаций; для вывода о замещении провести эксперимент с вариантами предложений.",
                "Срез синтетический; разница не является эффектом продукта или рассылки. Сравнение не скорректировано на смешивающие факторы.");
    }

    public Episode episode(UUID audienceId, String clientId) {
        audience(audienceId);
        if (clientId == null || clientId.isBlank() || clientId.length() > 100) {
            throw new IllegalArgumentException("Некорректный ID клиента");
        }
        return jdbc.query(LATEST + """
                SELECT x.client_id, TO_CHAR(x.as_of_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS as_of,
                       x.age, x.segment, x.has_active_dms, x.has_active_accident_policy,
                       x.active_policy_count, x.days_since_dms_purchase,
                       x.days_since_dms_push, x.days_since_onco_push,
                       x.onco_pushes_30d, x.all_product_pushes_7d,
                       x.previous_push_product, x.had_dms_push_14d,
                       x.is_control, x.purchased_30d
                FROM latest x
                WHERE x.client_id = ?
                  AND EXISTS (
                      SELECT 1 FROM cann_db.audience_member m
                      WHERE m.audience_id = ? AND m.client_id = x.client_id
                  )
                """, (rs, i) -> new Episode(
                rs.getString("client_id"), rs.getString("as_of"),
                rs.getObject("age", Integer.class), rs.getString("segment"),
                rs.getObject("has_active_dms", Boolean.class),
                rs.getObject("has_active_accident_policy", Boolean.class),
                rs.getObject("active_policy_count", Integer.class),
                rs.getObject("days_since_dms_purchase", Integer.class),
                rs.getObject("days_since_dms_push", Integer.class),
                rs.getObject("days_since_onco_push", Integer.class),
                rs.getObject("onco_pushes_30d", Integer.class),
                rs.getObject("all_product_pushes_7d", Integer.class),
                rs.getString("previous_push_product"),
                rs.getObject("had_dms_push_14d", Boolean.class),
                rs.getObject("is_control", Boolean.class),
                rs.getObject("purchased_30d", Boolean.class),
                "Доступны агрегированные признаки до T0 и факт покупки в окне 30 дней. Точная хронология событий и дата покупки не сохранены."
        ), clientId.trim(), audienceId).stream().findFirst().orElse(null);
    }
}
