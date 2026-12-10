"""Standard-library client for the platform's per-question model gateway."""
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request


class ModelGatewayError(RuntimeError):
    pass


class BudgetExceeded(ModelGatewayError):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ModelClient:
    def __init__(self, base_url, model_name, access_token, max_calls=1,
                 max_output_tokens=1024, timeout_seconds=120):
        parsed = urllib.parse.urlsplit(base_url)
        if (parsed.scheme not in ('http', 'https') or not parsed.hostname
                or parsed.username or parsed.password or parsed.query or parsed.fragment):
            raise ValueError('Invalid platform gateway URL')
        if not model_name or not access_token:
            raise ValueError('Missing platform gateway credentials')
        if not 1 <= int(max_calls) <= 100 or not 1 <= int(max_output_tokens) <= 16384:
            raise ValueError('Invalid platform budget')
        if not math.isfinite(float(timeout_seconds)) or not 0 < float(timeout_seconds) <= 3600:
            raise ValueError('Invalid platform timeout')
        self.base_url = base_url.rstrip('/')
        self.model_name = model_name
        self._access_token = access_token
        self.max_calls = int(max_calls)
        self.max_output_tokens = int(max_output_tokens)
        self.deadline = time.monotonic() + float(timeout_seconds)
        self.calls = 0
        self.last_usage = {}
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    @classmethod
    def from_environment(cls):
        required = ('WARGAME_MODEL_BASE_URL', 'WARGAME_MODEL_NAME', 'WARGAME_ACCESS_TOKEN',
                    'WARGAME_MAX_CALLS', 'WARGAME_MAX_OUTPUT_TOKENS', 'WARGAME_TIMEOUT_SECONDS')
        if any(not os.environ.get(key) for key in required):
            raise ValueError('Required platform environment is missing')
        return cls(*(os.environ[key] for key in required))

    def complete(self, messages, temperature=0, max_tokens=None):
        if self.calls >= self.max_calls:
            raise BudgetExceeded('Per-question model-call limit reached')
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise BudgetExceeded('Per-question deadline reached')
        cap = self.max_output_tokens if max_tokens is None else max_tokens
        if type(cap) is not int or not 1 <= cap <= self.max_output_tokens:
            raise BudgetExceeded('Output-token request exceeds the platform limit')
        if type(temperature) not in (int, float) or not math.isfinite(temperature) or not 0 <= temperature <= 2:
            raise ValueError('Temperature must be between 0 and 2')
        if not isinstance(messages, list) or not messages:
            raise ValueError('Messages must be a non-empty list')
        payload = json.dumps({'model': self.model_name, 'messages': messages,
                              'temperature': temperature, 'max_tokens': cap, 'stream': False},
                             ensure_ascii=False, allow_nan=False).encode('utf-8')
        req = urllib.request.Request(self.base_url + '/chat/completions', data=payload,
                                     headers={'Authorization': 'Bearer ' + self._access_token,
                                              'Content-Type': 'application/json'}, method='POST')
        self.calls += 1  # Failed attempts consume a call; no implicit retry loop.
        try:
            with self._opener.open(req, timeout=remaining) as response:
                raw = response.read(2 * 1024 * 1024 + 1)
        except urllib.error.HTTPError as exc:
            raise ModelGatewayError('Model gateway HTTP ' + str(exc.code)) from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise ModelGatewayError('Model gateway connection failed') from None
        if len(raw) > 2 * 1024 * 1024:
            raise ModelGatewayError('Model gateway response is too large')
        try:
            body = json.loads(raw)
            usage = body.get('usage') or {}
            self.last_usage = {key: value for key, value in usage.items()
                               if type(value) is int and value >= 0
                               and key in ('prompt_tokens', 'completion_tokens', 'total_tokens',
                                           'prompt_cache_hit_tokens', 'prompt_cache_miss_tokens')}
            output = body['choices'][0]['message']['content']
            if not isinstance(output, str):
                raise ValueError('No text response')
        except (ValueError, TypeError, KeyError, IndexError, AttributeError):
            raise ModelGatewayError('Invalid model gateway response') from None
        return {'output': output, 'usage': dict(self.last_usage)}
