export type LocalizedString = import('../runtime.js').LocalizedString;
export type Coverage_OfflineInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Coverage_OfflineInputs */
/**
* | output |
* | --- |
* | "Reconnect to schedule coverage. Nothing was sent." |
*
* @param {Coverage_OfflineInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const coverage_offline: ((inputs?: Coverage_OfflineInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_OfflineInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
