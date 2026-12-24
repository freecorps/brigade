export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_WaitingInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_WaitingInputs */
/**
* | output |
* | --- |
* | "Waiting for receipt…" |
*
* @param {Page_Test_WaitingInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_waiting: ((inputs?: Page_Test_WaitingInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_WaitingInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
