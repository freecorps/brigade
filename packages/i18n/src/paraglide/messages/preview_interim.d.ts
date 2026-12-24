export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_InterimInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_InterimInputs */
/**
* | output |
* | --- |
* | "A reachable incident commander gets the page first. Without one, these responders get it." |
*
* @param {Preview_InterimInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_interim: ((inputs?: Preview_InterimInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_InterimInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
