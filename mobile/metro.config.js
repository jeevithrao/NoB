// Metro must be able to follow imports from the shared, dependency-free folder.
// app.json disables Expo's export-time on-demand filesystem because it trims
// custom watchFolders during export; the regular file map is required here.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...new Set([...(config.watchFolders || []), path.resolve(__dirname, '../shared')])];
module.exports = config;
