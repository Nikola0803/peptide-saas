import { Document, Page, Text, View, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { money, shortDate } from "@/lib/format";
import type { StoreCurrency } from "@/lib/store-currency";

// EVLV palette (same as the transactional email layout in email.ts).
const INK = "#0e1113";
const FOREST = "#203a37";
const MUTED = "#6b7370";
const LINE = "#d8d3c7";
const PAPER = "#f4f1ea";

const styles = StyleSheet.create({
  page: { paddingBottom: 60, fontSize: 10, fontFamily: "Helvetica", color: "#1a1a1a" },
  band: { backgroundColor: INK, paddingHorizontal: 40, paddingVertical: 22, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  bandBrand: { fontSize: 18, fontFamily: "Helvetica-Bold", color: "#ffffff", letterSpacing: 3, textTransform: "uppercase" },
  bandSub: { fontSize: 8, color: LINE, letterSpacing: 1.5, textTransform: "uppercase", marginTop: 3 },
  bandRight: { alignItems: "flex-end" },
  bandKind: { fontSize: 16, fontFamily: "Helvetica-Bold", color: "#ffffff" },
  bandNumber: { fontSize: 10, color: LINE, marginTop: 2 },
  accent: { height: 3, backgroundColor: FOREST },
  body: { paddingHorizontal: 40, paddingTop: 24 },
  section: { marginBottom: 16 },
  label: { fontSize: 7.5, color: MUTED, textTransform: "uppercase", letterSpacing: 1, marginBottom: 3 },
  value: { fontSize: 10, marginBottom: 2 },
  valueStrong: { fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  meta: { flexDirection: "row", marginBottom: 6 },
  metaLabel: { width: 70, fontSize: 9, color: MUTED, textAlign: "right", marginRight: 8 },
  metaValue: { fontSize: 9, minWidth: 80, textAlign: "right" },
  table: { marginTop: 8 },
  tableHeader: { flexDirection: "row", paddingVertical: 7, paddingHorizontal: 8, backgroundColor: FOREST, color: "#ffffff", fontSize: 8.5, fontFamily: "Helvetica-Bold" },
  tableRow: { flexDirection: "row", paddingVertical: 7, paddingHorizontal: 8, borderBottom: `1px solid ${LINE}` },
  tableRowAlt: { backgroundColor: PAPER },
  colDesc: { flex: 3.4 },
  colQty: { flex: 0.8, textAlign: "right" },
  colPrice: { flex: 1.2, textAlign: "right" },
  colTotal: { flex: 1.2, textAlign: "right" },
  sku: { fontSize: 7.5, color: MUTED, marginTop: 1 },
  totalsBlock: { marginTop: 14, alignItems: "flex-end" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", width: 210, marginBottom: 4, paddingHorizontal: 8 },
  grandTotal: { flexDirection: "row", justifyContent: "space-between", width: 210, marginTop: 4, paddingVertical: 8, paddingHorizontal: 8, backgroundColor: INK, color: "#ffffff", fontFamily: "Helvetica-Bold", fontSize: 12 },
  payBox: { marginTop: 22, padding: 12, border: `1px solid ${LINE}`, backgroundColor: PAPER, borderRadius: 4 },
  stamp: { position: "absolute", top: 120, right: 40, paddingVertical: 6, paddingHorizontal: 14, border: "2px solid #2f7d4f", color: "#2f7d4f", fontSize: 16, fontFamily: "Helvetica-Bold", letterSpacing: 2, transform: "rotate(-8deg)" },
  stampOverdue: { border: "2px solid #b4442c", color: "#b4442c" },
  footer: { position: "absolute", bottom: 24, left: 40, right: 40, paddingTop: 8, borderTop: `1px solid ${LINE}`, fontSize: 7.5, color: MUTED },
});

type DocLine = { description: string; sku?: string | null; quantity: number; unitPriceCents: number; totalCents: number };

export type BillingDocProps = {
  kind: "Receipt" | "Invoice";
  documentNumber: string;
  brandName: string;
  brandDomain: string;
  issueDate: Date;
  dueDate?: Date | null;
  poNumber?: string | null;
  customerName: string;
  customerCompany?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  lines: DocLine[];
  subtotalCents: number;
  discountCents?: number;
  shippingCents?: number;
  taxCents: number;
  totalCents: number;
  notes?: string | null;
  paymentInstructions?: string | null;
  currency?: StoreCurrency;
  status?: string;
  paidAt?: Date | null;
};

export function BillingDocument(props: BillingDocProps) {
  const cur = props.currency ?? "USD";
  const m = (c: number) => money(c, cur);
  const status = props.status?.toUpperCase();
  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.band}>
          <View>
            <Text style={styles.bandBrand}>{props.brandName}</Text>
            {props.brandDomain ? <Text style={styles.bandSub}>{props.brandDomain}</Text> : null}
          </View>
          <View style={styles.bandRight}>
            <Text style={styles.bandKind}>{props.kind}</Text>
            <Text style={styles.bandNumber}>{props.documentNumber}</Text>
          </View>
        </View>
        <View style={styles.accent} />

        {props.kind === "Invoice" && status === "PAID" && <Text style={styles.stamp}>PAID</Text>}
        {props.kind === "Invoice" && status === "OVERDUE" && <Text style={[styles.stamp, styles.stampOverdue]}>OVERDUE</Text>}

        <View style={styles.body}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 18 }}>
            <View style={{ maxWidth: 260 }}>
              <Text style={styles.label}>Bill to</Text>
              <Text style={styles.valueStrong}>{props.customerName}</Text>
              {props.customerCompany ? <Text style={styles.value}>{props.customerCompany}</Text> : null}
              {props.customerAddress ? <Text style={styles.value}>{props.customerAddress}</Text> : null}
              {props.customerEmail ? <Text style={styles.value}>{props.customerEmail}</Text> : null}
              {props.customerPhone ? <Text style={styles.value}>{props.customerPhone}</Text> : null}
            </View>
            <View style={{ alignItems: "flex-end", paddingTop: 12 }}>
              <View style={styles.meta}>
                <Text style={styles.metaLabel}>Issue date</Text>
                <Text style={styles.metaValue}>{shortDate(props.issueDate)}</Text>
              </View>
              {props.dueDate ? (
                <View style={styles.meta}>
                  <Text style={styles.metaLabel}>Due date</Text>
                  <Text style={[styles.metaValue, { fontFamily: "Helvetica-Bold" }]}>{shortDate(props.dueDate)}</Text>
                </View>
              ) : null}
              {props.poNumber ? (
                <View style={styles.meta}>
                  <Text style={styles.metaLabel}>PO number</Text>
                  <Text style={styles.metaValue}>{props.poNumber}</Text>
                </View>
              ) : null}
              {props.paidAt && status === "PAID" ? (
                <View style={styles.meta}>
                  <Text style={styles.metaLabel}>Paid</Text>
                  <Text style={styles.metaValue}>{shortDate(props.paidAt)}</Text>
                </View>
              ) : null}
              <View style={styles.meta}>
                <Text style={styles.metaLabel}>Amount due</Text>
                <Text style={[styles.metaValue, { fontFamily: "Helvetica-Bold", fontSize: 11 }]}>
                  {status === "PAID" ? m(0) : m(props.totalCents)}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={styles.colDesc}>Description</Text>
              <Text style={styles.colQty}>Qty</Text>
              <Text style={styles.colPrice}>Unit price</Text>
              <Text style={styles.colTotal}>Amount</Text>
            </View>
            {props.lines.map((line, i) => (
              <View key={i} style={i % 2 === 1 ? [styles.tableRow, styles.tableRowAlt] : styles.tableRow} wrap={false}>
                <View style={styles.colDesc}>
                  <Text>{line.description}</Text>
                  {line.sku ? <Text style={styles.sku}>SKU {line.sku}</Text> : null}
                </View>
                <Text style={styles.colQty}>{line.quantity}</Text>
                <Text style={styles.colPrice}>{m(line.unitPriceCents)}</Text>
                <Text style={styles.colTotal}>{m(line.totalCents)}</Text>
              </View>
            ))}
          </View>

          <View style={styles.totalsBlock} wrap={false}>
            <View style={styles.totalRow}>
              <Text>Subtotal</Text>
              <Text>{m(props.subtotalCents)}</Text>
            </View>
            {props.discountCents ? (
              <View style={styles.totalRow}>
                <Text>Discount</Text>
                <Text>-{m(props.discountCents)}</Text>
              </View>
            ) : null}
            {props.shippingCents ? (
              <View style={styles.totalRow}>
                <Text>Shipping</Text>
                <Text>{m(props.shippingCents)}</Text>
              </View>
            ) : null}
            {props.taxCents > 0 ? (
              <View style={styles.totalRow}>
                <Text>Tax</Text>
                <Text>{m(props.taxCents)}</Text>
              </View>
            ) : null}
            <View style={styles.grandTotal}>
              <Text>Total {cur}</Text>
              <Text>{m(props.totalCents)}</Text>
            </View>
          </View>

          {props.paymentInstructions ? (
            <View style={styles.payBox} wrap={false}>
              <Text style={styles.label}>Payment instructions</Text>
              <Text style={styles.value}>{props.paymentInstructions}</Text>
              <Text style={[styles.value, { marginTop: 4, color: MUTED }]}>Reference: {props.documentNumber}</Text>
            </View>
          ) : null}

          {props.notes ? (
            <View style={[styles.section, { marginTop: 16 }]}>
              <Text style={styles.label}>Notes</Text>
              <Text style={styles.value}>{props.notes}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {props.brandName} · Products sold are intended for laboratory research use only. Not for human or
            veterinary use. Not evaluated by the FDA for any medical use.
          </Text>
        </View>
      </Page>
    </Document>
  );
}

export async function renderBillingPdf(props: BillingDocProps): Promise<Buffer> {
  return renderToBuffer(<BillingDocument {...props} />);
}
