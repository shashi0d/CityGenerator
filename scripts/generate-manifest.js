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

        // Merge with the existing manifest: keep the hand-tuned `generation`
        // config and each asset's role (and any other extra fields), so
        // re-scanning the folder never wipes them. New files get no role
        // until one is assigned in info.json.
        const existing = fs.existsSync(OUTPUT_FILE) ? await fs.readJson(OUTPUT_FILE) : {};
        const previous = new Map((existing.assets || []).map(a => [a.id, a]));
        const merged = assets.map(a => ({ ...(previous.get(a.id) || {}), ...a, ...pickKept(previous.get(a.id)) }));
        const added = assets.filter(a => !previous.has(a.id)).map(a => a.id);
        const removed = [...previous.keys()].filter(id => !assets.some(a => a.id === id));

        const manifest = {
            ...existing,
            generatedAt: new Date().toISOString(),
            assets: merged
        };

        await fs.outputJson(OUTPUT_FILE, manifest, { spaces: 2 });
        console.log(`Manifest generated at ${OUTPUT_FILE} with ${assets.length} assets.`);
        if (added.length) console.log(`  New (assign a role in info.json): ${added.join(', ')}`);
        if (removed.length) console.log(`  No longer on disk: ${removed.join(', ')}`);

    } catch (err) {
        console.error('Error generating manifest:', err);
    }
}

/** Fields from a previous manifest entry that a re-scan must not overwrite. */
function pickKept(prev) {
    if (!prev) return {};
    const kept = {};
    for (const key of ['role', 'type', 'path']) {
        if (prev[key] !== undefined) kept[key] = prev[key];
    }
    return kept;
}

generateManifest();
