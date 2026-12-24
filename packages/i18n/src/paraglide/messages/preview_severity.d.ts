export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_SeverityInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_SeverityInputs */
/**
* | output |
* | --- |
* | "Severity" |
*
* @param {Preview_SeverityInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_severity: ((inputs?: Preview_SeverityInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_SeverityInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
