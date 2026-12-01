import json
from pathlib import Path

import pytest

SCHEMA_DIR = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "json-schema"


@pytest.fixture(scope="session")
def schema():
    def load(name: str) -> dict:
        path = SCHEMA_DIR / f"{name}.json"
        if not path.exists():
            pytest.fail(f"{path} missing; run `npm run contracts:schema` at the repo root")
        return json.loads(path.read_text(encoding="utf-8"))

    return load
