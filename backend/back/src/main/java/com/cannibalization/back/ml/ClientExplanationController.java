package com.cannibalization.back.ml;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.http.client.SimpleClientHttpRequestFactory;

import java.time.Duration;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

@RestController
@RequestMapping("/api/clients")
public class ClientExplanationController {

    private final MlFeatureService features;
    private final RestClient mlClient;
    private final boolean remote;

    public ClientExplanationController(MlFeatureService features,
                                       @Value("${ml.base-url:http://localhost:8001}") String baseUrl,
                                       @Value("${ml.mode:mock}") String mode) {
        this.features = features;
        var requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofSeconds(5));
        requestFactory.setReadTimeout(Duration.ofSeconds(65));
        this.mlClient = RestClient.builder()
                .baseUrl(baseUrl)
                .requestFactory(requestFactory)
                .build();
        this.remote = "remote".equalsIgnoreCase(mode);
    }

    public record FeatureEffect(String name, Object value, Double contribution, String direction) {}

    public record Explanation(String clientId, String modelVersion, Double probability,
                              Double referenceProbability, String method, Integer sampleCount,
                              List<FeatureEffect> topFeatures) {}

    private record ExplainRequest(MlFeatureService.ClientFeatures client) {}

    @PostMapping("/{clientId}/explain")
    public Explanation explain(@PathVariable String clientId) {
        if (!remote) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Explanations are available only in ML mode");
        }
        var snapshot = features.forClient(clientId);
        var result = mlClient.post()
                .uri("/explain")
                .contentType(MediaType.APPLICATION_JSON)
                .body(new ExplainRequest(snapshot))
                .retrieve()
                .body(Explanation.class);
        if (result == null || result.topFeatures() == null || result.topFeatures().size() != 3) {
            throw new IllegalStateException("ML service returned an invalid explanation");
        }
        return result;
    }
}
