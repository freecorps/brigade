export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_NoneInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_NoneInputs */
/**
* | output |
* | --- |
* | "No reachable phones" |
*
* @param {Preview_NoneInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_none: ((inputs?: Preview_NoneInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_NoneInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
