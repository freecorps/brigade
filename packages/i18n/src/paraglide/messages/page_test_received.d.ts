export type LocalizedString = import('../runtime.js').LocalizedString;
export type Page_Test_ReceivedInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Page_Test_ReceivedInputs */
/**
* | output |
* | --- |
* | "Test page received" |
*
* @param {Page_Test_ReceivedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const page_test_received: ((inputs?: Page_Test_ReceivedInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Page_Test_ReceivedInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
