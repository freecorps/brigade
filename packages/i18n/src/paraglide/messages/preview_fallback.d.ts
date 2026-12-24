export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_FallbackInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_FallbackInputs */
/**
* | output |
* | --- |
* | "Fallback to all responders with phones" |
*
* @param {Preview_FallbackInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_fallback: ((inputs?: Preview_FallbackInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_FallbackInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
