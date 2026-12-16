import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';

// Custom plugin to serve assets from external directory
const serveExternalAssets = () => ({
    name: 'serve-external-assets',
    configureServer(server) {
        server.middlewares.use('/assets', (req, res, next) => {
            // req.url is the path after '/assets', e.g., '/Buildings/Building_1.fbx'
            // We need to decodeURIComponent to handle spaces in 'Separate Models FBX' if they were in URL? 
            // Actually usually URL is percent encoded.
            // But req.url here comes from Vite/Node http.

            try {
                const decodePath = decodeURIComponent(req.url);
                const externalDir = path.resolve(__dirname, '../Separate Models FBX');
                const filePath = path.join(externalDir, decodePath);

                if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
                    // Serve file
                    const stat = fs.statSync(filePath);
                    res.writeHead(200, {
                        'Content-Type': 'application/octet-stream',
                        'Content-Length': stat.size,
                        'Access-Control-Allow-Origin': '*'
                    });
                    const readStream = fs.createReadStream(filePath);
                    readStream.pipe(res);
                } else {
                    next();
                }
            } catch (e) {
                console.error("Error serving asset:", e);
                next();
            }
        });
    }
});

// Dev-only: receives the baked pedestrian from __explore.bakeCharacter()
const saveBakedCharacter = () => ({
    name: 'save-baked-character',
    apply: 'serve',
    configureServer(server) {
        server.middlewares.use('/__dev/character', (req, res) => {
            if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
            const chunks = [];
            let size = 0;
            req.on('data', c => { size += c.length; if (size > 20e6) req.destroy(); else chunks.push(c); });
            req.on('end', () => {
                const buf = Buffer.concat(chunks);
                if (buf.toString('ascii', 0, 4) !== 'glTF') { res.statusCode = 400; res.end('not a GLB'); return; }
                const out = path.resolve(__dirname, 'public/character.glb');
                fs.writeFileSync(out, buf);
                res.end('saved ' + out + ' (' + buf.length + ' bytes)');
            });
        });
    },
});

export default defineConfig({
    plugins: [react(), serveExternalAssets(), saveBakedCharacter()],
    server: {
        fs: {
            allow: [
                path.resolve(__dirname, '..')
            ]
        }
    }
});
