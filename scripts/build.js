const fs = require('fs');
const path = require('path');

const rootDir = path.join(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

fs.rmSync(distDir, { recursive: true, force: true });

const dirs = [
    path.join(distDir, 'static', 'js'),
    path.join(distDir, 'static', 'css'),
    path.join(distDir, 'static', 'css', 'async'),
    path.join(distDir, 'static', 'media'),
    path.join(distDir, 'images'),
    path.join(distDir, 'assets'),
    path.join(distDir, 'translations'),
];

for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.cpSync(path.join(rootDir, 'scripts'), path.join(distDir, 'static', 'js'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(distDir, 'static', 'css'), { recursive: true });
fs.cpSync(path.join(rootDir, 'styles'), path.join(distDir, 'static', 'css', 'async'), { recursive: true });
fs.cpSync(path.join(rootDir, 'images'), path.join(distDir, 'static', 'media'), { recursive: true });
fs.cpSync(path.join(rootDir, 'images'), path.join(distDir, 'images'), { recursive: true });

if (fs.existsSync(path.join(rootDir, 'assets'))) {
    fs.cpSync(path.join(rootDir, 'assets'), path.join(distDir, 'assets'), { recursive: true });
}

if (fs.existsSync(path.join(rootDir, 'js'))) {
    fs.cpSync(path.join(rootDir, 'js'), path.join(distDir, 'js'), { recursive: true });
}

for (const file of ['index.html', 'service-worker.js']) {
    const src = path.join(rootDir, file);
    if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(distDir, file));
    }
}

const swSrc = path.join(rootDir, 'service-worker.js');
if (fs.existsSync(swSrc)) {
    fs.copyFileSync(swSrc, path.join(distDir, 'static', 'js', 'service-worker.js'));
}

fs.writeFileSync(path.join(distDir, 'translations', 'en.json'), '{}', 'utf8');

require('./inject_env.js');
console.log('[BUILD] Generated production output in dist/');
