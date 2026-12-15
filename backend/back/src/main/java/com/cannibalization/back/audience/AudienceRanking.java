package com.cannibalization.back.audience;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;

public final class AudienceRanking {
    private AudienceRanking() {
    }

    public record Place(int rank, boolean top10) {}

    public static Map<String, Place> rank(Map<String, Double> probabilities) {
        var sorted = new ArrayList<>(probabilities.entrySet());
        for (var prediction : sorted) {
            double probability = prediction.getValue() == null ? Double.NaN : prediction.getValue();
            if (!Double.isFinite(probability) || probability < 0 || probability > 1) {
                throw new IllegalArgumentException("Некорректная вероятность для клиента " + prediction.getKey());
            }
        }

        sorted.sort(Comparator
                .<Map.Entry<String, Double>>comparingDouble(Map.Entry::getValue)
                .reversed()
                .thenComparing(Map.Entry::getKey));

        int selected = (sorted.size() + 9) / 10;
        Map<String, Place> result = new LinkedHashMap<>();
        for (int i = 0; i < sorted.size(); i++) {
            result.put(sorted.get(i).getKey(), new Place(i + 1, i < selected));
        }
        return result;
    }
}
