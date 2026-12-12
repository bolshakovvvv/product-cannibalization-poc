from functools import lru_cache
import hashlib
import json
import logging
import math
import os
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import sklearn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger(__name__)
EXPECTED_SKLEARN = "1.9.1"
EXPECTED_FEATURE_COUNT = 46
EXPECTED_TARGET = "Y_30d"
MODEL_PATH = Path(os.getenv("MODEL_PATH", Path(__file__).with_name("model.joblib")))
BACKGROUND_PATH = Path(__file__).with_name("explanation_background.json")
EXPLANATION_SAMPLES = 24


class ClientInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    clientId: str = Field(min_length=1)
    features: dict[str, Any]


class ExplainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client: ClientInput


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    clients: list[ClientInput] = Field(min_length=1, max_length=200)


@lru_cache(maxsize=1)
def load_bundle() -> dict[str, Any]:
    # A mismatch can give wrong predictions even if deserialization succeeds.
    if sklearn.__version__ != EXPECTED_SKLEARN:
        if os.getenv("ML_ALLOW_SKLEARN_MISMATCH") != "1":
            raise RuntimeError(
                f"Model trained with scikit-learn {EXPECTED_SKLEARN}, "
                f"running with {sklearn.__version__}. Install the matching version."
            )
        logger.warning("UNSAFE TEST MODE: scikit-learn mismatch %s vs %s", sklearn.__version__, EXPECTED_SKLEARN)

    if not MODEL_PATH.is_file():
        raise RuntimeError(f"Model file not found: {MODEL_PATH}")
    bundle = joblib.load(MODEL_PATH)
    if not isinstance(bundle, dict):
        raise RuntimeError("Expected model bundle dict")
    if not all(k in bundle for k in ("model", "features", "categorical", "name", "target")):
        raise RuntimeError("Model bundle is missing required metadata")
    if bundle["target"] != EXPECTED_TARGET:
        raise RuntimeError(f"Wrong target: {bundle['target']}")
    if len(bundle["features"]) != EXPECTED_FEATURE_COUNT:
        raise RuntimeError(f"Expected 46 features, got {len(bundle['features'])}")
    if len(set(bundle["features"])) != EXPECTED_FEATURE_COUNT:
        raise RuntimeError("Duplicate feature names")
    if not set(bundle["categorical"]).issubset(set(bundle["features"])):
        raise RuntimeError("Categorical features missing from feature list")
    if not hasattr(bundle["model"], "predict_proba"):
        raise RuntimeError("Model has no predict_proba")
    threshold = bundle.get("threshold")
    if not isinstance(threshold, (int, float)) or not math.isfinite(float(threshold)) or not 0 <= threshold <= 1:
        raise RuntimeError("Invalid or missing threshold in model bundle")
    if not bundle.get("version") or not bundle.get("data_cutoff"):
        raise RuntimeError("Missing model version or data cutoff")
    return bundle


def training_categories(bundle: dict[str, Any]) -> dict[str, list[str]]:
    """Inspect the fitted one-hot encoder, not guessed categories."""
    calibrated = bundle["model"].calibrated_classifiers_[0]
    pipe = calibrated.estimator
    prep = pipe.named_steps["columntransformer"]
    encoder = prep.named_transformers_["cat"]
    cat_columns = next(cols for name, _, cols in prep.transformers_ if name == "cat")
    return {
        str(column): [str(value) for value in values]
        for column, values in zip(cat_columns, encoder.categories_)
    }


@lru_cache(maxsize=1)
def top_features() -> list[dict[str, Any]]:
    """Aggregate forest importances back to the original input columns."""
    try:
        bundle = load_bundle()
        fitted = bundle["model"].calibrated_classifiers_[0].estimator
        prep = fitted.named_steps["columntransformer"]
        forest = next(estimator for estimator in fitted.named_steps.values()
                      if hasattr(estimator, "feature_importances_"))
        output_names = prep.get_feature_names_out()
        importances = forest.feature_importances_
        if len(output_names) != len(importances):
            raise ValueError("Transformed features do not match importance vector")
        sources = sorted(bundle["features"], key=len, reverse=True)
        totals = {name: 0.0 for name in sources}
        for output_name, importance in zip(output_names, importances):
            name = str(output_name).split("__", 1)[-1]
            if name.startswith("missingindicator_"):
                name = name[len("missingindicator_"):]
            source = next((candidate for candidate in sources
                           if name == candidate or name.startswith(candidate + "_")), None)
            if source is not None:
                totals[source] += float(importance)
        if not any(totals.values()):
            raise ValueError("Cannot map feature importances to model inputs")
        return [
            {"name": name, "importance": round(value, 6)}
            for name, value in sorted(totals.items(), key=lambda item: (-item[1], item[0]))[:3]
        ]
    except (AttributeError, KeyError, TypeError, ValueError, StopIteration, IndexError):
        logger.exception("Global feature importances are unavailable")
        return []


app = FastAPI(title="Onco Push ML (46 features)", version="1.0.0")


@app.get("/health")
def health():
    bundle = load_bundle()
    return {
        "status": "UP",
        "modelVersion": bundle["version"],
        "threshold": float(bundle["threshold"]),
        "dataCutoff": bundle["data_cutoff"],
        "target": bundle["target"],
        "featureCount": len(bundle["features"]),
        "sklearnVersion": sklearn.__version__,
        "topFeatures": top_features(),
    }


@app.get("/schema")
def schema():
    bundle = load_bundle()
    return {
        "modelVersion": bundle["version"],
        "threshold": float(bundle["threshold"]),
        "dataCutoff": bundle["data_cutoff"],
        "target": bundle["target"],
        "features": bundle["features"],
        "categorical": bundle["categorical"],
        "categoricalValues": training_categories(bundle),
    }


def to_frame(request: PredictRequest, bundle: dict[str, Any]) -> pd.DataFrame:
    features = bundle["features"]
    expected = set(features)
    categories = training_categories(bundle)
    seen = set()
    rows: list[dict[str, Any]] = []

    for client in request.clients:
        if client.clientId in seen:
            raise HTTPException(status_code=422, detail=f"Duplicate clientId: {client.clientId}")
        seen.add(client.clientId)

        missing = sorted(expected - client.features.keys())
        extra = sorted(client.features.keys() - expected)
        if missing or extra:
            raise HTTPException(
                status_code=422,
                detail={"clientId": client.clientId, "missingFeatures": missing, "extraFeatures": extra},
            )
        row: dict[str, Any] = {}
        for name in features:
            value = client.features[name]
            if name in categories:
                normalized = "nan" if value is None else value
                if not isinstance(normalized, str) or normalized not in categories[name]:
                    raise HTTPException(
                        status_code=422,
                        detail={
                            "clientId": client.clientId,
                            "feature": name,
                            "invalidCategory": normalized,
                            "allowedCategories": categories[name],
                        },
                    )
                row[name] = normalized
            elif value is None:
                row[name] = np.nan
            elif isinstance(value, bool):
                row[name] = int(value)
            elif isinstance(value, (int, float)) and math.isfinite(value):
                row[name] = float(value)
            else:
                raise HTTPException(
                    status_code=422,
                    detail={"clientId": client.clientId, "feature": name, "problem": "Expected finite number, boolean, or null"},
                )
        rows.append(row)
    return pd.DataFrame(rows, columns=features)


@app.post("/predict")
def predict(request: PredictRequest):
    bundle = load_bundle()
    frame = to_frame(request, bundle)
    try:
        probabilities = bundle["model"].predict_proba(frame)[:, 1]
    except Exception:
        logger.exception("Inference error")
        raise HTTPException(status_code=500, detail="Prediction failed; inspect Python logs")
    if not all(math.isfinite(float(p)) and 0 <= p <= 1 for p in probabilities):
        logger.error("Model returned invalid probability")
        raise HTTPException(status_code=500, detail="Invalid model probabilities")
    return {
        "modelVersion": bundle["version"],
        "threshold": float(bundle["threshold"]),
        "dataCutoff": bundle["data_cutoff"],
        "target": bundle["target"],
        "predictions": [
            {
                "clientId": client.clientId,
                "probability": float(prob),
                "recommendation": "SEND" if prob >= bundle["threshold"] else "DO_NOT_SEND",
            }
            for client, prob in zip(request.clients, probabilities)
        ],
    }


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


@app.post("/explain")
def explain(request: ExplainRequest):
    try:
        return explain_features(request.client.clientId, request.client.features)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Local feature explanation failed")
        raise HTTPException(status_code=500, detail="Could not calculate client explanation")
