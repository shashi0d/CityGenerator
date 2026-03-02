const fs = require('fs-extra');
const path = require('path');

const ASSETS_DIR = path.resolve(__dirname, '../../Separate Models FBX');
const OUTPUT_FILE = path.resolve(__dirname, '../public/info.json');

const CATEGORIES = ['Buildings', 'Roads', 'Props', 'Vehicles'];

async function generateManifest() {
    try {
        console.log(`Scanning assets in ${ASSETS_DIR}...`);

        if (!fs.existsSync(ASSETS_DIR)) {
            console.error(`Error: Assets directory not found at ${ASSETS_DIR}`);
            return;
        }

        const assets = [];

        for (const category of CATEGORIES) {
            const categoryDir = path.join(ASSETS_DIR, category);
            if (fs.existsSync(categoryDir)) {
                const files = await fs.readdir(categoryDir);
                for (const file of files) {
                    if (path.extname(file).toLowerCase() === '.fbx') {
                        const assetId = path.basename(file, '.fbx');

                        let type = category.toLowerCase().slice(0, -1);
                        let subtype = 'default';

                        if (category === 'Roads') {
                            if (assetId.includes('Crossroad')) subtype = 'crossing';
                            else if (assetId.includes('T-Junction')) subtype = 't-junction';
                            else if (assetId.includes('Turn')) subtype = 'turn';
                            else subtype = 'straight';
                        }

                        // Fix generic plural conversion
                        if (category === 'Props') type = 'prop';
                        if (category === 'Vehicles') type = 'vehicle';

                        assets.push({
                            id: assetId,
                            type: type,
                            subtype: subtype,
                            category: category,
                            // Ensure path starts with /assets so it hits our middleware
                            path: `/assets/${category}/${file}`,
                            absPath: path.join(categoryDir, file)
                        });
                    }
                }
            }
        }

        const rootFiles = await fs.readdir(ASSETS_DIR);
        for (const file of rootFiles) {
            if (path.extname(file).toLowerCase() === '.fbx') {
                const stats = await fs.stat(path.join(ASSETS_DIR, file));
                if (stats.isDirectory()) continue;

                const assetId = path.basename(file, '.fbx');
                assets.push({
                    id: assetId,
                    type: 'vehicle',
                    subtype: 'default',
                    category: 'Vehicles',
                    path: `/assets/${file}`,
                    absPath: path.join(ASSETS_DIR, file)
                });
            }
        }

        const manifest = {
            generatedAt: new Date().toISOString(),
            assets: assets
        };

        await fs.outputJson(OUTPUT_FILE, manifest, { spaces: 2 });
        console.log(`Manifest generated at ${OUTPUT_FILE} with ${assets.length} assets.`);

    } catch (err) {
        console.error('Error generating manifest:', err);
    }
}

generateManifest();
