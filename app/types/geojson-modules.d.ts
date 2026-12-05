declare module "geojson-world-map" {
    const worldMapGeoJson: {
        type: "FeatureCollection";
        features: any[];
        [key: string]: any;
    };

    export default worldMapGeoJson;
}

declare module "china-map-geojson/lib/china.js" {
    const chinaMapGeoJson: {
        type: "FeatureCollection";
        features: any[];
    };

    export default chinaMapGeoJson;
}
