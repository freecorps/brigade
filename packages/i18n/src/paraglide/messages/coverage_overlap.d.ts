export type LocalizedString = import('../runtime.js').LocalizedString;
export type Coverage_OverlapInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Coverage_OverlapInputs */
/**
* | output |
* | --- |
* | "During an overlap, the most recently added override wins." |
*
* @param {Coverage_OverlapInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const coverage_overlap: ((inputs?: Coverage_OverlapInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_OverlapInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
