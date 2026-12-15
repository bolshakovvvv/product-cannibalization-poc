from functools import lru_cache
import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from feature_data import ClientInput, PredictRequest, to_frame
from model_info import load_bundle

BACKGROUND_PATH = Path(__file__).with_name("explanation_background.json")
EXPLANATION_SAMPLES = 24

@lru_cache(maxsize=1)
def explanation_background() -> pd.DataFrame:
    bundle = load_bundle()
    with BACKGROUND_PATH.open(encoding="utf-8") as source:
        profiles = json.load(source)
    if not isinstance(profiles, list) or len(profiles) < EXPLANATION_SAMPLES:
        raise RuntimeError("Not enough training profiles for local explanation")
    request = PredictRequest(clients=[
        ClientInput(clientId=f"reference-{i}", features=profile)
        for i, profile in enumerate(profiles)
    ])
    return to_frame(request, bundle)

def explain_features(client_id: str, client_features: dict[str, Any]) -> dict[str, Any]:
    bundle = load_bundle()
    features = bundle["features"]
    original = to_frame(
        PredictRequest(clients=[ClientInput(clientId=client_id, features=client_features)]),
        bundle,
    )
    reference = explanation_background()
    seed = int.from_bytes(hashlib.sha256(client_id.encode("utf-8")).digest()[:8], "big")
    rng = np.random.default_rng(seed)
    samples = rng.choice(len(reference), size=EXPLANATION_SAMPLES, replace=False)

    candidates: list[dict[str, Any]] = []
    paths: list[list[int]] = []
    orders: list[list[int]] = []
    for index in samples:
        row = reference.iloc[int(index)].to_dict()
        path = [len(candidates)]
        candidates.append(row.copy())
        order = rng.permutation(len(features)).tolist()
        orders.append(order)
        for column_index in order:
            column = features[int(column_index)]
            row[column] = original.iloc[0][column]
            candidates.append(row.copy())
            path.append(len(candidates) - 1)
        paths.append(path)

    frame = pd.DataFrame(candidates, columns=features)
    probabilities = bundle["model"].predict_proba(frame)[:, 1]
    if len(probabilities) != len(candidates) or not np.isfinite(probabilities).all():
        raise ValueError("Invalid probabilities returned during explanation")

    contributions = dict.fromkeys(features, 0.0)
    baselines: list[float] = []
    for path, order in zip(paths, orders):
        baselines.append(float(probabilities[path[0]]))
        for position, feature_index in enumerate(order):
            feature = features[int(feature_index)]
            contributions[feature] += float(
                probabilities[path[position + 1]] - probabilities[path[position]]
            ) / EXPLANATION_SAMPLES

    probability = float(bundle["model"].predict_proba(original)[0, 1])
    ranking = sorted(features, key=lambda x: (-abs(contributions[x]), x))
    return {
        "clientId": client_id,
        "modelVersion": bundle["version"],
        "probability": probability,
        "referenceProbability": float(np.mean(baselines)),
        "method": "permutation_shap_approx",
        "sampleCount": EXPLANATION_SAMPLES,
        "topFeatures": [
            {
                "name": name,
                "value": client_features[name],
                "contribution": round(contributions[name], 6),
                "direction": "NEUTRAL" if abs(contributions[name]) < 0.000001
                else "UP" if contributions[name] > 0 else "DOWN",
            }
            for name in ranking[:3]
        ],
    }

