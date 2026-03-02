export class CityModel {
    constructor(width, height) {
        this.width = width;
        this.height = height;
        this.grid = [];
        this.initializeGrid();
    }

    initializeGrid() {
        for (let x = 0; x < this.width; x++) {
            this.grid[x] = [];
            for (let y = 0; y < this.height; y++) {
                this.grid[x][y] = {
                    type: 'empty',
                    assetId: null,
                    rotation: 0,
                    x: x,
                    y: y,
                    collapsed: false,
                    options: [] // For WFC
                };
            }
        }
    }

    getCell(x, y) {
        if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
            return this.grid[x][y];
        }
        return null; // Boundary
    }

    setCell(x, y, data) {
        if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
            this.grid[x][y] = { ...this.grid[x][y], ...data };
        }
    }

    getNeighbors(x, y) {
        return {
            north: this.getCell(x, y - 1),
            east: this.getCell(x + 1, y),
            south: this.getCell(x, y + 1),
            west: this.getCell(x - 1, y)
        };
    }
}
