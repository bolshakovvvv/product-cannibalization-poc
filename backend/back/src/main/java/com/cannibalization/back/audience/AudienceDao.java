package com.cannibalization.back.audience;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.stereotype.Repository;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Repository
public class AudienceDao {

    private final NamedParameterJdbcTemplate jdbc;

    public AudienceDao(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, UUID> findSnapshots(Set<String> clientIds) {
        Map<String, UUID> snapshots = new HashMap<>();
        jdbc.query("""
                SELECT DISTINCT ON (client_id) client_id, id
                FROM cann_db.client_snapshot
                WHERE client_id IN (:ids)
                ORDER BY client_id, as_of_at DESC, id DESC
                """, Map.of("ids", clientIds), rs -> {
            snapshots.put(rs.getString("client_id"), rs.getObject("id", UUID.class));
        });
        return snapshots;
    }

    public void createAudience(UUID id, String filename, int rows, int duplicates) {
        jdbc.update("""
                INSERT INTO cann_db.audience
                    (id, source_filename, input_row_count, duplicate_count)
                VALUES (:id, :filename, :rows, :duplicates)
                """, new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("filename", filename)
                .addValue("rows", rows)
                .addValue("duplicates", duplicates));
    }

    public record Member(UUID id, UUID audienceId, String clientId,
                         int position, UUID snapshotId, String status) {}

    public void addMembers(List<Member> members) {
        var rows = members.stream().map(m -> new MapSqlParameterSource()
                .addValue("id", m.id())
                .addValue("audienceId", m.audienceId())
                .addValue("clientId", m.clientId())
                .addValue("position", m.position())
                .addValue("snapshotId", m.snapshotId())
                .addValue("status", m.status()))
                .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate("""
                INSERT INTO cann_db.audience_member
                    (id, audience_id, client_id, position, snapshot_id, status)
                VALUES (:id, :audienceId, :clientId, :position, :snapshotId, :status)
                """, rows);
    }

    public List<Map<String, Object>> getMembers(UUID audienceId) {
        return jdbc.queryForList("""
                SELECT client_id AS "clientId", status, snapshot_id AS "snapshotId"
                FROM cann_db.audience_member
                WHERE audience_id = :id
                ORDER BY position
                """, Map.of("id", audienceId));
    }

    public Map<String, Object> snapshotDates(UUID audienceId) {
        return jdbc.queryForMap("""
                SELECT MIN(cs.as_of_at)::date AS snapshot_from,
                       MAX(cs.as_of_at)::date AS snapshot_to
                FROM cann_db.audience_member am
                JOIN cann_db.client_snapshot cs ON cs.id = am.snapshot_id
                WHERE am.audience_id = :audienceId
                """, Map.of("audienceId", audienceId));
    }
}
