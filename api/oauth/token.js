const DEFAULT_CLIENT_ID = '359xgZMJ7fcSTO5VbjG58';

function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(payload));
}

function parseBody(req) {
    if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
    if (typeof req.body === 'string') {
        return Promise.resolve(req.body ? JSON.parse(req.body) : {});
    }
    return new Promise((resolve, reject) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 65536) req.destroy();
        });
        req.on('end', () => {
            try {
                const ct = String(req.headers['content-type'] || '');
                if (!raw) return resolve({});
                if (ct.includes('application/x-www-form-urlencoded')) {
                    return resolve(Object.fromEntries(new URLSearchParams(raw)));
                }
                return resolve(JSON.parse(raw));
            } catch (err) {
                reject(err);
            }
        });
        req.on('error', reject);
    });
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return sendJson(res, 405, {
            error: 'method_not_allowed',
            error_description: 'Use POST for token exchange.',
        });
    }

    try {
        const payload = await parseBody(req);
        const code = typeof payload.code === 'string' ? payload.code.trim() : '';
        const codeVerifier = typeof payload.code_verifier === 'string' ? payload.code_verifier.trim() : '';
        const redirectUri = typeof payload.redirect_uri === 'string' ? payload.redirect_uri.trim() : '';
        const clientId = typeof payload.client_id === 'string' && payload.client_id.trim()
            ? payload.client_id.trim()
            : DEFAULT_CLIENT_ID;
        const grantType = typeof payload.grant_type === 'string' && payload.grant_type.trim()
            ? payload.grant_type.trim()
            : 'authorization_code';

        if (!code || !codeVerifier || !redirectUri) {
            return sendJson(res, 400, {
                error: 'invalid_request',
                error_description: 'Missing required PKCE token exchange parameters (code, code_verifier, redirect_uri).',
            });
        }

        const isStaging = payload.is_staging === true || req.headers['x-deriv-staging'] === '1';
        const tokenUrl = isStaging
            ? 'https://staging-auth.deriv.com/oauth2/token'
            : 'https://auth.deriv.com/oauth2/token';

        const form = new URLSearchParams({
            grant_type: grantType,
            client_id: clientId,
            code,
            redirect_uri: redirectUri,
            code_verifier: codeVerifier,
        });

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const upstream = await fetch(tokenUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Accept: 'application/json',
                },
                body: form.toString(),
                signal: controller.signal,
            });

            const text = await upstream.text();
            let data;
            try {
                data = JSON.parse(text);
            } catch {
                data = {
                    error: upstream.ok ? 'invalid_response' : 'token_exchange_failed',
                    error_description: `Token exchange returned status ${upstream.status}.`,
                };
            }
            return sendJson(res, upstream.status, data);
        } finally {
            clearTimeout(timer);
        }
    } catch (err) {
        const isAbort = err && err.name === 'AbortError';
        return sendJson(res, isAbort ? 504 : 500, {
            error: isAbort ? 'timeout' : 'server_error',
            error_description: isAbort ? 'Deriv OAuth token exchange timed out.' : 'Unable to complete token exchange.',
        });
    }
};
