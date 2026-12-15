from functools import lru_cache
import logging
import math
import os
from pathlib import Path
from typing import Any

import joblib
import sklearn

logger = logging.getLogger(__name__)
EXPECTED_SKLEARN = "1.9.1"
EXPECTED_FEATURE_COUNT = 46
EXPECTED_TARGET = "Y_30d"
MODEL_PATH = Path(os.getenv("MODEL_PATH", Path(__file__).with_name("model.joblib")))

@lru_cache(maxsize=1)
def load_bundle() -> dict[str, Any]:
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

