package com.cannibalization.back.audience;

import com.cannibalization.back.ml.MlPredictionService;
import com.cannibalization.back.ml.MlDecisionMetadataService;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/clients")
public class MockClientPredictionController {

    private final MlPredictionService ml;
    private final MlDecisionMetadataService metadata;

    public MockClientPredictionController(MlPredictionService ml,
                                          MlDecisionMetadataService metadata) {
        this.ml = ml;
        this.metadata = metadata;
    }

    @PostMapping("/{clientId}/predict")
    public Map<String, Object> predict(@PathVariable String clientId) {
        double probability = ml.predictClient(clientId);
        String segment = ml.mode().equals("MOCK")
                ? (probability >= 0.7 ? "HIGH" : probability >= 0.4 ? "MEDIUM" : "LOW")
                : "UNRANKED";

        var modelInfo = metadata.current();
        var result = new LinkedHashMap<String, Object>();
        result.put("clientId", clientId);
        result.put("mode", ml.mode());
        result.put("probability", probability);
        result.put("segment", segment);
        result.put("modelInfo", modelInfo);
        result.put("sendDecision", modelInfo == null ? null : modelInfo.recommendation(probability));
        return result;
    }
}
