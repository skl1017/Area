// expo/metro-config already handles the npm workspace: do not add watchFolders
// or resolver paths here.
const { getDefaultConfig } = require('expo/metro-config')
const { withNativeWind } = require('nativewind/metro')

module.exports = withNativeWind(getDefaultConfig(__dirname), { input: './global.css' })
