package com.cannibalization.back.ml;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.List;

@Service
public class MlDecisionMetadataService {
    private final RestClient client;
    private final boolean remote;

    public record FeatureImportance(String name, Double importance) {}

    public record ModelInfo(String modelVersion, Double threshold, String dataCutoff,
                            List<FeatureImportance> topFeatures) {
        public ModelInfo {
            if (modelVersion == null || modelVersion.isBlank() || threshold == null
                    || !Double.isFinite(threshold) || threshold < 0 || threshold > 1) {
                throw new IllegalStateException("ML service returned invalid model metadata");
            }
        }

        public String recommendation(double probability) {
            return probability >= threshold ? "SEND" : "DO_NOT_SEND";
        }
    }

    public MlDecisionMetadataService(@Value("${ml.base-url:http://localhost:8001}") String baseUrl,
                                      @Value("${ml.mode:mock}") String mode) {
        this.client = RestClient.builder().baseUrl(baseUrl).build();
        this.remote = "remote".equalsIgnoreCase(mode);
    }

    public ModelInfo current() {
        if (!remote) {
            return null;
        }
        ModelInfo info = client.get().uri("/health").retrieve().body(ModelInfo.class);
        if (info == null) {
            throw new IllegalStateException("ML service returned no model metadata");
        }
        return info;
    }
}
