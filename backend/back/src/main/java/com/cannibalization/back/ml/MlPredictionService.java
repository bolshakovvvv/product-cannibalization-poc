package com.cannibalization.back.ml;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class MlPredictionService {

    private static final int BATCH_SIZE = 200;

    private final MlFeatureService features;
    private final MlHttpClient http;
    private final String mode;

    public MlPredictionService(MlFeatureService features,
                               MlHttpClient http,
                               @Value("${ml.mode:mock}") String mode) {
        if (!mode.equals("mock") && !mode.equals("remote")) {
            throw new IllegalArgumentException("ml.mode must be mock or remote");
        }
        this.features = features;
        this.http = http;
        this.mode = mode;
    }

    public String mode() {
        return mode.equals("remote") ? "ML" : "MOCK";
    }

    public double predictClient(String clientId) {
        var client = features.forClient(clientId);
        return predict(List.of(client)).get(clientId);
    }

    public Map<String, Double> predictAudience(UUID audienceId) {
        return predict(features.forAudience(audienceId));
    }

    private Map<String, Double> predict(List<MlFeatureService.ClientFeatures> clients) {
        Map<String, Double> result = new LinkedHashMap<>();
        if (clients.isEmpty()) return result;

        if (mode.equals("mock")) {
            for (var client : clients) {
                double probability = (10 + Math.floorMod(client.clientId().hashCode(), 81)) / 100.0;
                result.put(client.clientId(), probability);
            }
            return result;
        }

        Map<String, Double> received = new HashMap<>();
        for (int offset = 0; offset < clients.size(); offset += BATCH_SIZE) {
            var batch = clients.subList(offset, Math.min(offset + BATCH_SIZE, clients.size()));
            for (var prediction : http.predict(batch)) {
                if (prediction.clientId() == null || prediction.probability() == null
                        || !Double.isFinite(prediction.probability())
                        || prediction.probability() < 0 || prediction.probability() > 1) {
                    throw new IllegalStateException("Invalid ML prediction");
                }
                if (received.putIfAbsent(prediction.clientId(), prediction.probability()) != null) {
                    throw new IllegalStateException("ML returned duplicate client ID: " + prediction.clientId());
                }
            }
        }
        for (var client : clients) {
            Double probability = received.get(client.clientId());
            if (probability == null) {
                throw new IllegalStateException("ML returned no prediction for: " + client.clientId());
            }
            result.put(client.clientId(), probability);
        }
        if (result.size() != received.size()) {
            throw new IllegalStateException("ML returned unexpected client IDs");
        }
        return result;
    }
}
