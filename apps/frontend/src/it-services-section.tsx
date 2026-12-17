import { IT_DESCRIPTION } from "./seo";

export function ITServicesSection() {
  return (
    <section className="section" aria-labelledby="it-services-heading">
      <div className="container">
        <h2 id="it-services-heading">IT Services &amp; Technology Solutions</h2>
        <p className="section-lead">{IT_DESCRIPTION}</p>
      </div>
    </section>
  );
}
