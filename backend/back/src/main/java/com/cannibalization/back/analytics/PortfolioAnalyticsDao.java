package com.cannibalization.back.analytics;

import com.cannibalization.back.analytics.PortfolioAnalyticsService.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Repository
public class PortfolioAnalyticsDao {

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

    public PortfolioAnalyticsDao(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static String sourceColumn(Product product) {
        return switch (product) {
            case DMS -> "has_active_dms";
            case ACCIDENT -> "has_active_accident_policy";
        };
    }

    private static String dimensionExpression(Dimension dimension) {
        return switch (dimension) {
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

    private record Query(String cte, List<Object> args) {}

    private static Double rate(long buyers, long observed) {
        return observed == 0 ? null : (double) buyers / observed;
    }

    private static Double pp(Double left, Double right) {
        return left == null || right == null ? null : (left - right) * 100.0;
    }

    private static String status(Boolean value) {
        return value == null ? "UNKNOWN" : value ? "WITH" : "WITHOUT";
    }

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
                SELECT a.id::text AS audience_id,
                       COUNT(m.id) AS input_clients,
                       COUNT(m.snapshot_id) AS found_clients
                FROM cann_db.audience a
                LEFT JOIN cann_db.audience_member m ON m.audience_id = a.id
                GROUP BY a.id
                ORDER BY a.id
                """, (rs, i) -> {
            long total = rs.getLong("input_clients");
            long found = rs.getLong("found_clients");
            return new AudienceInfo(rs.getString("audience_id"), total, found, total - found);
        });
    }

    public AudienceInfo audience(UUID audienceId) {
        var rows = jdbc.query("""
                SELECT a.id::text AS audience_id,
                       COUNT(m.id) AS input_clients,
                       COUNT(m.snapshot_id) AS found_clients
                FROM cann_db.audience a
                LEFT JOIN cann_db.audience_member m ON m.audience_id = a.id
                WHERE a.id = ?
                GROUP BY a.id
                """, (rs, i) -> {
            long total = rs.getLong("input_clients");
            long found = rs.getLong("found_clients");
            return new AudienceInfo(rs.getString("audience_id"), total, found, total - found);
        }, audienceId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    public List<Group> groups(Filter f) {
        var q = filtered(f);
        return jdbc.query(q.cte() + """
                SELECT x.%s AS source_flag,
                       COUNT(*) AS clients,
                       COUNT(x.purchased_30d) AS observed,
                       COUNT(*) FILTER (WHERE x.purchased_30d IS TRUE) AS buyers
                FROM filtered x
                GROUP BY 1
                """.formatted(sourceColumn(f.source())), (rs, i) -> {
            Boolean flag = rs.getObject("source_flag", Boolean.class);
            long observed = rs.getLong("observed");
            long buyers = rs.getLong("buyers");
            return new Group(status(flag), rs.getLong("clients"), observed, buyers, rate(buyers, observed));
        }, q.args().toArray());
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
                """.formatted(sourceColumn(f.source())), (rs, i) -> {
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
                """.formatted(dimensionExpression(dimension), sourceColumn(f.source())), (rs, i) -> {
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

    private record Check(String code, String label, String sqlColumn) {}

    private static final List<Check> CHECKS = List.of(
            new Check("DMS_PUSH_14D", "Предложение ДМС за 14 дней", "x.had_dms_push_14d"),
            new Check("DMS_PURCHASE_90D", "Покупка ДМС за 90 дней", "x.purchased_dms_90d"),
            new Check("HIGH_PRESSURE", "Более 3 пушей за 7 дней", "(x.all_product_pushes_7d > 3)"),
            new Check("ACCIDENT", "Действующий полис НС", "x.has_active_accident_policy"),
            new Check("NO_MEDICAL_SPEND", "Нет медрасходов за 90 дней", "x.no_medical_spend_previous_90d"),
            new Check("PAST_ONCO", "Ранее открывал онко-предложение", "x.opened_onco_push_before")
    );



    public List<Alternative> alternatives(Filter filter) {
        var query = filtered(filter);
        var result = new ArrayList<Alternative>();
        for (var check : CHECKS) {
            var sql = query.cte() + """
                    SELECT COUNT(*) FILTER (WHERE (%1$s) IS TRUE) AS yes_clients,
                           COUNT(x.purchased_30d) FILTER (WHERE (%1$s) IS TRUE) AS yes_observed,
                           COUNT(*) FILTER (WHERE (%1$s) IS TRUE AND x.purchased_30d IS TRUE) AS yes_buyers,
                           COUNT(*) FILTER (WHERE (%1$s) IS FALSE) AS no_clients,
                           COUNT(x.purchased_30d) FILTER (WHERE (%1$s) IS FALSE) AS no_observed,
                           COUNT(*) FILTER (WHERE (%1$s) IS FALSE AND x.purchased_30d IS TRUE) AS no_buyers
                    FROM filtered x
                    """.formatted(check.sqlColumn());
            result.add(jdbc.queryForObject(sql, (rs, i) -> {
                long yesObserved = rs.getLong("yes_observed");
                long yesBuyers = rs.getLong("yes_buyers");
                long noObserved = rs.getLong("no_observed");
                long noBuyers = rs.getLong("no_buyers");
                Double yesRate = rate(yesBuyers, yesObserved);
                Double noRate = rate(noBuyers, noObserved);
                return new Alternative(check.code(), check.label(), rs.getLong("yes_clients"),
                        yesObserved, yesBuyers, yesRate, rs.getLong("no_clients"),
                        noObserved, noBuyers, noRate, pp(yesRate, noRate));
            }, query.args().toArray()));
        }
        return List.copyOf(result);
    }

    public boolean hasScenarioData() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT to_regclass('cann_db.product_scenario_outcome') IS NOT NULL", Boolean.class));
    }

    public ScenarioCounts scenarioCounts(Filter filter) {
        var q = filtered(filter);
        return jdbc.queryForObject(q.cte() + """
                SELECT COUNT(*) AS clients,
                       COUNT(*) FILTER (WHERE o.neutral IS TRUE) AS neutral_buyers,
                       COUNT(*) FILTER (WHERE o.substitution IS TRUE) AS substitution_buyers,
                       COUNT(*) FILTER (WHERE o.complementarity IS TRUE) AS complementarity_buyers
                FROM filtered x
                JOIN cann_db.product_scenario_outcome o ON o.snapshot_id = x.id
                """, (rs, i) -> new ScenarioCounts(
                rs.getLong("clients"), rs.getLong("neutral_buyers"),
                rs.getLong("substitution_buyers"), rs.getLong("complementarity_buyers")),
                q.args().toArray());
    }

    public record ScenarioCounts(long clients, long neutralBuyers,
                                 long substitutionBuyers, long complementarityBuyers) {}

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

    public Episode episode(UUID audienceId, String clientId) {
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
