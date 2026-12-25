export type LocalizedString = import('../runtime.js').LocalizedString;
export type Coverage_ExpiredInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Coverage_ExpiredInputs */
/**
* | output |
* | --- |
* | "Choose a new start time. This time has passed." |
*
* @param {Coverage_ExpiredInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const coverage_expired: ((inputs?: Coverage_ExpiredInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_ExpiredInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
