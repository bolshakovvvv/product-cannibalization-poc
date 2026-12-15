package com.cannibalization.back.ml;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class MlFeatureService {

    private final MlFeatureDao dao;

    public MlFeatureService(MlFeatureDao dao) {
        this.dao = dao;
    }

    public record ClientFeatures(String clientId, Map<String, Object> features) {}

    public ClientFeatures forClient(String clientId) {
        return dao.findClient(clientId).stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Client not found"));
    }

    public List<ClientFeatures> forAudience(UUID audienceId) {
        return dao.findAudience(audienceId);
    }
}
