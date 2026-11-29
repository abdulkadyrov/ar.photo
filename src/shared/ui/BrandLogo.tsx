import logo from "../brand/khanzama-logo.svg";

/** The approved wordmark belongs inside the instant-photo frame. */
export function BrandLogo() {
  return <img className="khanzama-logo" src={logo} alt="KHANZAMA" width={96} height={120} />;
}
