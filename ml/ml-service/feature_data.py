import math
from typing import Any

import numpy as np
import pandas as pd
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from model_info import training_categories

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

