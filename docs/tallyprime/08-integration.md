# Integration

## File import and export
Export: Excel, XML, JSON (7.0+), PDF, HTML, JPEG, PNG, ASCII. Import (Alt+O): Excel with sample files or mapping templates (.tsf), XML, JSON, bank statements, GST returns. Docs by Ira creates vouchers from files.

## XML over HTTP
- Enable the HTTP server; default port **9000**; a company must be loaded. Two official pages give different menu paths (F1 > Settings > Advanced Configuration, or Exchange > Data Synchronisation).
- POST to http://host:9000 as text/xml (UTF-16 for currency symbols).

```xml
<ENVELOPE>
 <HEADER><VERSION>1</VERSION><TALLYREQUEST>EXPORT</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>List of Ledgers</ID></HEADER>
 <BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY>
</ENVELOPE>
```

- TALLYREQUEST: Export, Import, Execute. TYPE: Data, Collection, Object, Function, Action. Response STATUS: 1 success, 0 failure.
- Classic import shape: HEADER/TALLYREQUEST "Import Data"; BODY/IMPORTDATA with REQUESTDESC/REPORTNAME and REQUESTDATA/TALLYMESSAGE containing VOUCHER (attributes VCHTYPE, ACTION="Create").
- [BG] Real vouchers use ALLLEDGERENTRIES.LIST (LEDGERNAME, ISDEEMEDPOSITIVE, AMOUNT). **Debit = ISDEEMEDPOSITIVE Yes with a negative amount**; credit = No with a positive amount. Dates are YYYYMMDD. Masters match by name, so create ledgers first. Test against a real instance.

## JSON (7.0+)
Native object schema; JSONEX recommended. Headers: version, tallyrequest, type, id, optional subtype and detailed-response. Body: static_variables (svExportFormat, svMstImportFormat or svVchImportFormat, svCurrentCompany), fetchlist, tdlmessage, tallymessage. Without svCurrentCompany the active company is used. The page does not state a port.

## ODBC
As server, collections query like tables: `Select $Name, $ClosingBalance from Ledger`. As client, TDL collections read external databases. Excel can connect.

## TDL
Tally Definition Language is Tally's own language for reports, screens, fields, validation and integration (collections, objects, reports, functions, formulae). Tool: TallyPrime Developer. [BG: add-ons ship as TDL or TCP files.]
