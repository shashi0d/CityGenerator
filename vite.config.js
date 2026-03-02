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

export default defineConfig({
    plugins: [react(), serveExternalAssets()],
    server: {
        fs: {
            allow: [
                path.resolve(__dirname, '..')
            ]
        }
    }
});
