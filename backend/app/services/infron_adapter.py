"""Opt-in Infron preset for the OpenAI-compatible chat engine."""

import math

import httpx

from app.services.engine_registry import InvalidModel, check_model_id
from app.services.openai_chat_adapter import PROBE_TIMEOUT_SECONDS, InvalidConfig, OpenAIChatAdapter
from app.services.provider_adapter import EngineProbe, ModelOption, ProviderStatus, TurnContext, TurnOutcome

BASE_URL = "https://llm.onerouter.pro/v1"
BALANCE_URL = "https://api.onerouter.pro/v1/balance"


def _supports_text(modalities) -> bool:
    # Some providers publish "Text" instead of "text".
    return isinstance(modalities, list) and any(isinstance(m, str) and m.lower() == "text" for m in modalities)


def _chat_ids(data) -> list[str]:
    """The public catalog also contains media, embedding and display-only entries."""
    ids = set()
    for item in data if isinstance(data, list) else []:
        if not isinstance(item, dict) or item.get("category_type") != "LLM":
            continue
        if item.get("deprecated") is not False or item.get("is_display_only") is not False:
            continue
        endpoints = item.get("supported_endpoint_types")
        if not isinstance(endpoints, list) or "openai" not in endpoints:
            continue
        if not _supports_text(item.get("input_modalities")) or not _supports_text(item.get("output_modalities")):
            continue
        model = item.get("id")
        if isinstance(model, str) and model == model.strip():
            # Gemini image generators also advertise text output in this catalog.
            if model.startswith("google/gemini-") and "-image" in model:
                continue
            try:
                check_model_id(model)
            except InvalidModel:
                continue
            ids.add(model)
    return sorted(ids)


class InfronAdapter(OpenAIChatAdapter):
    key = "infron"
    label = "Infron"
    preset = True
    max_models = 600
    not_configured = "Save your Infron inference key in Settings → Engines."
    config_fields = [
        {"name": "api_key", "label": "Infron inference key", "kind": "secret", "required": True},
        {"name": "model", "label": "Default model", "placeholder": "provider/model"},
    ]
    setup = {
        "credential": "api_key", "docs_url": "https://infron.ai/dashboard/apiKeys",
        "notes": ["The engine checks the key against Infron's balance endpoint. Choose a model before chatting.",
                  "Chat history and tool results go to Infron and its upstream providers. Model charges may apply."],
    }

    def validate_config(self, payload: dict, current: dict | None) -> dict:
        base = payload.get("base_url")
        if base and (not isinstance(base, str) or base.strip().rstrip("/") != BASE_URL):
            raise InvalidConfig("Infron uses a fixed address. Use the OpenAI-compatible engine for a proxy.")
        config = super().validate_config({**payload, "base_url": BASE_URL}, current)
        if not self._configured(config):
            raise InvalidConfig(self.not_configured)
        return config

    @staticmethod
    def _configured(config: dict) -> bool:
        key = config.get("api_key")
        return (config.get("base_url") == BASE_URL and isinstance(key, str) and bool(key)
                and key.isascii() and key.isprintable() and " " not in key)

    async def status(self) -> ProviderStatus:
        result = await self._check(catalog=False)
        return ProviderStatus(ready=result.ready, installed=result.installed, signed_in=result.signed_in, error=result.reason)

    async def probe(self) -> EngineProbe:
        return await self._check(catalog=True)

    async def _check(self, *, catalog: bool) -> EngineProbe:
        config = self.config or {}
        if not self._configured(config):
            return EngineProbe(installed=False, ready=False, reason=self.not_configured)
        async with self._client(httpx.Timeout(PROBE_TIMEOUT_SECONDS)) as client:
            # /models is public. Only the authenticated balance request checks the
            # inference key. Never put the account name, balance or body in the result.
            try:
                response = await client.get(BALANCE_URL, headers=self._headers(config))
                if response.status_code in (401, 403):
                    return EngineProbe(installed=True, ready=False, signed_in=False,
                                       reason="Infron refused the key. Check the inference key in Settings → Engines.")
                response.raise_for_status()
                amount = response.json().get("credit_balance")
                if type(amount) not in (int, float) or not math.isfinite(amount):
                    raise ValueError
            except (httpx.HTTPError, ValueError, AttributeError, OverflowError):
                return EngineProbe(installed=True, ready=False, reason="Could not verify the Infron key. Try again later.")
            if not catalog:
                return EngineProbe(installed=True, ready=True, signed_in=True)
            try:
                response = await client.get(f"{BASE_URL}/models")
                response.raise_for_status()
                ids = _chat_ids(response.json().get("data"))[:self.max_models]
            except (httpx.HTTPError, ValueError, AttributeError):
                ids = []
        default = config.get("model")
        if default and default not in ids:
            ids.insert(0, default)
        models = [ModelOption(mid, mid, mid == default, reasoning_effort_configurable=False) for mid in ids]
        return EngineProbe(installed=True, ready=True, signed_in=True, models=models)

    async def run_turn(self, ctx: TurnContext, sink, gate) -> TurnOutcome:
        if not self._configured(ctx.engine_config or self.config or {}):
            return TurnOutcome("failed", error=self.not_configured, error_code="engine_not_configured")
        return await super().run_turn(ctx, sink, gate)

    async def generate_text(self, prompt: str, *, config: dict | None = None, **kwargs) -> str:
        if not self._configured(config or self.config or {}):
            raise RuntimeError(self.not_configured)
        return await super().generate_text(prompt, config=config, **kwargs)
