import logging
import math
import sklearn

from fastapi import FastAPI, HTTPException

from model_info import load_bundle, top_features, training_categories
from feature_data import ExplainRequest, PredictRequest, to_frame
from client_explanation import explain_features

logger = logging.getLogger(__name__)
app = FastAPI(title="ONKO-PUSH-POC ML")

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

@app.post("/explain")
def explain(request: ExplainRequest):
    try:
        return explain_features(request.client.clientId, request.client.features)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Local feature explanation failed")
        raise HTTPException(status_code=500, detail="Could not calculate client explanation")

