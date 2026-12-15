const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8080;
const LOCAL_CLIENT_ID = '359xgZMJ7fcSTO5VbjG58';
const SIMULATION_ACCOUNT_IDS = new Set(['ROT91841550', 'ROT91181979']);
const SIMULATION_STARTING_BALANCE = 500;
const simulationAccounts = new Map();

const MIME_TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.cur': 'application/octet-stream',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.otf': 'font/otf',
    '.wasm': 'application/wasm',
    '.frag': 'text/plain',
    '.bin': 'application/octet-stream',
};

function getSimulationAccount(accountId) {
    if (!simulationAccounts.has(accountId)) {
        simulationAccounts.set(accountId, {
            accountId,
            balance: SIMULATION_STARTING_BALANCE,
            trades: [],
        });
    }

    return simulationAccounts.get(accountId);
}

function sendJson(res, statusCode, payload) {
    res.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(payload));
}

function parseRequestBody(rawBody, contentType = '') {
    if (!rawBody) return {};
    if (contentType.includes('application/x-www-form-urlencoded')) {
        return Object.fromEntries(new URLSearchParams(rawBody));
    }
    return JSON.parse(rawBody);
}

function handleOAuthTokenExchange(req, res, url) {
    if (url !== '/api/oauth/token') return false;
    if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method_not_allowed', error_description: 'Use POST for token exchange.' });
        return true;
    }

    let body = '';
    req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 65536) {
            req.destroy();
        }
    });
    req.on('end', async () => {
        try {
            const payload = parseRequestBody(body, req.headers['content-type'] || '');
            const code = typeof payload.code === 'string' ? payload.code.trim() : '';
            const codeVerifier = typeof payload.code_verifier === 'string' ? payload.code_verifier.trim() : '';
            const redirectUri = typeof payload.redirect_uri === 'string' ? payload.redirect_uri.trim() : '';
            const clientId = typeof payload.client_id === 'string' && payload.client_id.trim()
                ? payload.client_id.trim()
                : LOCAL_CLIENT_ID;
            const grantType = typeof payload.grant_type === 'string' && payload.grant_type.trim()
                ? payload.grant_type.trim()
                : 'authorization_code';

            if (!code || !codeVerifier || !redirectUri) {
                sendJson(res, 400, {
                    error: 'invalid_request',
                    error_description: 'Missing required PKCE token exchange parameters (code, code_verifier, redirect_uri).',
                });
                return;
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
                sendJson(res, upstream.status, data);
            } finally {
                clearTimeout(timer);
            }
        } catch (err) {
            const isAbort = err && err.name === 'AbortError';
            sendJson(res, isAbort ? 504 : 500, {
                error: isAbort ? 'timeout' : 'server_error',
                error_description: isAbort ? 'Deriv OAuth token exchange timed out.' : 'Unable to complete token exchange.',
            });
        }
    });
    return true;
}

function handleSimulationApi(req, res, url) {
    if (!url.startsWith('/api/simulation')) return false;

    const accountId = req.headers['x-account-id'];
    if (!SIMULATION_ACCOUNT_IDS.has(accountId)) {
        sendJson(res, 403, { error: 'Simulation is not available for this account.' });
        return true;
    }

    const account = getSimulationAccount(accountId);
    if (req.method === 'GET' && url === '/api/simulation') {
        sendJson(res, 200, account);
        return true;
    }

    if (req.method === 'POST' && url === '/api/simulation/reset') {
        account.balance = SIMULATION_STARTING_BALANCE;
        account.trades = [];
        sendJson(res, 200, account);
        return true;
    }

    if (req.method === 'POST' && url === '/api/simulation/trade') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            try {
                const trade = JSON.parse(body || '{}');
                const amount = Number(trade.amount);
                const profit = Number(trade.profit || 0);
                if (!Number.isFinite(amount) || amount <= 0 || amount > account.balance) {
                    sendJson(res, 400, { error: 'Trade amount must be positive and within the simulation balance.' });
                    return;
                }
                if (!Number.isFinite(profit)) {
                    sendJson(res, 400, { error: 'Trade profit must be a valid number.' });
                    return;
                }

                account.balance = Number((account.balance - amount + profit).toFixed(2));
                account.trades.push({
                    id: `simulation-${Date.now()}`,
                    amount,
                    profit,
                    result: trade.result === 'win' ? 'win' : 'loss',
                    createdAt: new Date().toISOString(),
                });
                sendJson(res, 200, account);
            } catch {
                sendJson(res, 400, { error: 'Invalid simulation trade data.' });
            }
        });
        return true;
    }

    sendJson(res, 404, { error: 'Simulation endpoint not found.' });
    return true;
}

const server = http.createServer((req, res) => {
    const cleanLogUrl = (req.url || '/').split('?')[0];
    console.log(`${req.method} ${cleanLogUrl}`);

    let url = cleanLogUrl;

    if (handleOAuthTokenExchange(req, res, url)) return;
    if (handleSimulationApi(req, res, url)) return;
    
    // Normalize URL paths to filesystem paths
    let filePath = '';
    if (url === '/' || url === '/index.html') {
        filePath = path.join(__dirname, 'index.html');
    } else if (url === '/service-worker.js') {
        filePath = path.join(__dirname, 'service-worker.js');
    } else if (url.startsWith('/static/js/')) {
        const fileName = url.substring('/static/js/'.length);
        filePath = path.join(__dirname, 'scripts', fileName);
    } else if (url.startsWith('/static/css/')) {
        const fileName = url.substring('/static/css/'.length);
        filePath = path.join(__dirname, 'styles', fileName);
    } else if (url.startsWith('/static/media/')) {
        const fileName = url.substring('/static/media/'.length);
        filePath = path.join(__dirname, 'images', fileName);
    } else if (url.startsWith('/images/')) {
        const fileName = url.substring('/images/'.length);
        filePath = path.join(__dirname, 'images', fileName);
    } else if (url.startsWith('/js/')) {
        const fileName = url.substring('/js/'.length);
        filePath = path.join(__dirname, 'js', fileName);
    } else if (url.startsWith('/assets/')) {
        const fileName = url.substring('/assets/'.length);
        filePath = path.join(__dirname, 'assets', fileName);
    } else {
        // Fallback: look in root, scripts, styles, images
        filePath = path.join(__dirname, url);
    }
    
    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            // Check in other directories as fallback
            const baseName = path.basename(url);
            const fallbackPaths = [
                path.join(__dirname, 'scripts', baseName),
                path.join(__dirname, 'styles', baseName),
                path.join(__dirname, 'images', baseName)
            ];
            
            let found = false;
            for (const fp of fallbackPaths) {
                if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
                    filePath = fp;
                    found = true;
                    break;
                }
            }
            
            if (!found) {
                if (url.startsWith('/translations/') && url.endsWith('.json')) {
                    res.writeHead(200, {
                        'Content-Type': 'application/json',
                        'Cache-Control': 'no-cache',
                    });
                    res.end('{}');
                    return;
                }
                const isSpaNavigation = !path.extname(url) && !url.startsWith('/static/') && !url.startsWith('/js/') && !url.startsWith('/assets/') && !url.startsWith('/api/');
                if (isSpaNavigation) {
                    filePath = path.join(__dirname, 'index.html');
                } else {
                    console.log(`Not found: ${cleanLogUrl} (resolved to: ${filePath})`);
                    res.writeHead(404, { 'Content-Type': 'text/plain' });
                    res.end('404 Not Found');
                    return;
                }
            }
        }
        
        const ext = path.extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        
        res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache',
        });
        fs.createReadStream(filePath).pipe(res);
    });
});

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}/`);
});
