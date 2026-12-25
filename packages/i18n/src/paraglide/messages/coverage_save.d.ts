export type LocalizedString = import('../runtime.js').LocalizedString;
export type Coverage_SaveInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Coverage_SaveInputs */
/**
* | output |
* | --- |
* | "Confirm coverage" |
*
* @param {Coverage_SaveInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const coverage_save: ((inputs?: Coverage_SaveInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_SaveInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
