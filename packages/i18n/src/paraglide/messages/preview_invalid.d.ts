export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_InvalidInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_InvalidInputs */
/**
* | output |
* | --- |
* | "Choose a valid local time." |
*
* @param {Preview_InvalidInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_invalid: ((inputs?: Preview_InvalidInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_InvalidInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
