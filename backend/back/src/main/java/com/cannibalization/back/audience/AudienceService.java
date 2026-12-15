package com.cannibalization.back.audience;

import com.cannibalization.back.ml.MlDecisionMetadataService;
import com.cannibalization.back.ml.MlPredictionService;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class AudienceService {

    private final AudienceDao dao;
    private final MlPredictionService ml;
    private final MlDecisionMetadataService metadata;

    public AudienceService(AudienceDao dao, MlPredictionService ml,
                           MlDecisionMetadataService metadata) {
        this.dao = dao;
        this.ml = ml;
        this.metadata = metadata;
    }

    @Transactional
    public AudienceUploadResponse upload(MultipartFile file) {
        var parsed = parseCsv(file);
        var clientIds = parsed.clientIds();
        int rowCount = parsed.rowCount();

        Map<String, UUID> snapshots = dao.findSnapshots(clientIds);

        UUID audienceId = UUID.randomUUID();
        int duplicates = rowCount - clientIds.size();

        dao.createAudience(audienceId, file.getOriginalFilename(), rowCount, duplicates);

        List<AudienceDao.Member> members = new ArrayList<>();
        int position = 1;
        int foundCount = 0;

        for (String clientId : clientIds) {
            UUID snapshotId = snapshots.get(clientId);

            if (snapshotId != null) {
                foundCount++;
            }

            members.add(new AudienceDao.Member(UUID.randomUUID(), audienceId, clientId,
                    position++, snapshotId, snapshotId != null ? "FOUND" : "NOT_FOUND"));
        }

        dao.addMembers(members);

        return new AudienceUploadResponse(
                audienceId,
                file.getOriginalFilename(),
                rowCount,
                clientIds.size(),
                duplicates,
                foundCount,
                clientIds.size() - foundCount
        );
    }

    private record ParsedCsv(Set<String> clientIds, int rowCount) {}

    private ParsedCsv parseCsv(MultipartFile file) {
        var clientIds = new LinkedHashSet<String>();
        int rowCount = 0;
        try {
            String content = new String(file.getBytes(), StandardCharsets.UTF_8)
                    .replace("\uFEFF", "");
            var format = CSVFormat.DEFAULT.builder()
                    .setHeader()
                    .setSkipHeaderRecord(true)
                    .setTrim(true)
                    .setIgnoreEmptyLines(true)
                    .get();

            try (var parser = CSVParser.parse(content, format)) {
                if (!parser.getHeaderMap().containsKey("client_id")) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                            "CSV должен содержать колонку client_id");
                }
                for (var row : parser) {
                    String clientId = row.get("client_id");
                    if (!clientId.isBlank()) {
                        clientIds.add(clientId);
                        rowCount++;
                    }
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (clientIds.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CSV не содержит клиентов");
        }
        return new ParsedCsv(clientIds, rowCount);
    }

    public List<Map<String, Object>> getMembers(UUID audienceId) {
        return dao.getMembers(audienceId);
    }

    public Map<String, Object> analyze(UUID audienceId) {
        var members = getMembers(audienceId);
        var probabilities = ml.predictAudience(audienceId);
        var modelInfo = metadata.current();
        var ranking = AudienceRanking.rank(probabilities);
        var predictions = new ArrayList<Map<String, Object>>();

        boolean realMl = ml.mode().equals("ML");
        int high = 0, medium = 0, low = 0;
        double sum = 0;
        double selectedSum = 0;
        int analyzed = 0;
        int top10Count = 0;

        for (var member : members) {
            var result = new LinkedHashMap<>(member);
            String clientId = (String) member.get("clientId");
            Double probability = probabilities.get(clientId);

            if (probability != null) {
                var place = ranking.get(clientId);
                analyzed++;
                sum += probability;
                result.put("probability", probability);
                result.put("sendDecision", modelInfo == null ? null : modelInfo.recommendation(probability));
                result.put("rank", place.rank());
                result.put("isTop10", place.top10());
                if (place.top10()) {
                    top10Count++;
                    selectedSum += probability;
                }

                if (realMl) {
                    result.put("segment", place.top10() ? "TOP_10" : "OTHER");
                } else {
                    String segment = probability >= 0.7 ? "HIGH"
                            : probability >= 0.4 ? "MEDIUM" : "LOW";
                    switch (segment) {
                        case "HIGH" -> high++;
                        case "MEDIUM" -> medium++;
                        case "LOW" -> low++;
                    }
                    result.put("segment", segment);
                }
            } else {
                result.put("probability", null);
                result.put("sendDecision", null);
                result.put("rank", null);
                result.put("isTop10", false);
                result.put("segment", "NO_DATA");
            }
            predictions.add(result);
        }

        predictions.sort(Comparator
                .comparingInt((Map<String, Object> item) ->
                        item.get("rank") == null ? Integer.MAX_VALUE : ((Number) item.get("rank")).intValue())
                .thenComparing(item -> (String) item.get("clientId")));

        var summary = new LinkedHashMap<String, Object>();
        summary.put("totalClients", members.size());
        summary.put("analyzedClients", analyzed);
        summary.put("averageProbability",
                analyzed == 0 ? null : Math.round(sum / analyzed * 10000.0) / 10000.0);

        summary.put("top10Count", top10Count);
        summary.put("otherCount", analyzed - top10Count);
        summary.put("top10AverageProbability",
                top10Count == 0 ? null : Math.round(selectedSum / top10Count * 10000.0) / 10000.0);

        summary.put("highCount", high);
        summary.put("mediumCount", medium);
        summary.put("lowCount", low);

        var response = new LinkedHashMap<String, Object>();
        response.put("audienceId", audienceId);
        response.put("mode", ml.mode());
        response.put("modelInfo", modelInfo);
        response.put("summary", summary);
        response.put("predictions", predictions);
        var dates = dao.snapshotDates(audienceId);
        response.put("snapshotFrom", dates.get("snapshot_from"));
        response.put("snapshotTo", dates.get("snapshot_to"));
        return response;
    }
}
