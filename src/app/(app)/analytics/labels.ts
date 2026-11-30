// Friendly names for the events the EVLV site sends; anything else (custom
// goals) is shown by its raw name.
export const EVENT_LABELS: Record<string, string> = {
  view_content: "Viewed a product",
  add_to_cart: "Added to cart",
  remove_from_cart: "Removed from cart",
  view_cart: "Opened cart",
  cart_checkout_click: "Clicked checkout in cart",
  begin_checkout: "Started checkout",
  identify: "Entered email",
  order_submit_attempt: "Pressed place order",
  order_submit_error: "Order error",
  order_created: "Placed order",
  order_submitted: "Saw order confirmation",
  payment_link_click: "Clicked payment link",
  research_gate_view: "Saw sign-in wall",
  research_gate_accept: "Passed sign-in wall",
  evlv_lead: "Lead (affiliate / wholesale)",
  evlv_purchase: "Purchase pixel",
  outbound_click: "Clicked an outbound link",
  lead: "Lead",
  purchase: "Purchase",
};
