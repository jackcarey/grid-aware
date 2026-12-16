export const introHtml = `<h1>grid-aware</h1>
<p>
  A small API that combines <a href="https://electricitymaps.com">Electricity Maps</a>
  (global) with the UK
  <a href="https://carbonintensity.org.uk">NESO Carbon Intensity API</a> (DNO region) behind one normalized endpoint,
  falling back to Electricity Maps' annual averages via <a href="https://www.thegreenwebfoundation.org/co2-js/">CO2.js</a> when live data is unavailable.
</p>
<p>
  Add <code>surplus=true</code> to GB requests for NESO's surplus forecast from
  <a href="https://bmrs.elexon.co.uk/surplus-forecast-and-margin">Elexon BMRS</a> and a suggested time to run compute.
</p>
<p>
  Read about the scope and caveats on the <a href="https://jackcarey.co.uk/projects/grid-aware/">project page</a> and <a href="https://jackcarey.co.uk/contact/?subject=grid-aware">get in touch</a> with questions or feedback.
</p>

<p id="live-intensity">Current grid intensity: <strong id="live-intensity-value">loading&hellip;</strong></p>
<div id="live-mix" hidden>
  <p>Generation mix:</p>
  <ol id="live-mix-list"><li>unknown</li></ol>
</div>
<details>
  <summary>Full API response</summary>
  <pre id="live-response">loading&hellip;</pre>
</details>
<ul id="live-attribution"></ul>
<script type="module">
  import { initGridAware } from "/grid-aware/index.js";
  const valueEl = document.getElementById("live-intensity-value");
  const mixEl = document.getElementById("live-mix");
  const mixListEl = document.getElementById("live-mix-list");
  const responseEl = document.getElementById("live-response");
  const attributionEl = document.getElementById("live-attribution");
  const liveQueryEl = document.getElementById("live-query");
  initGridAware({
    apiBaseUrl: location.origin,
    // No zone given - the worker defaults to the visitor's Cloudflare-detected location (though any location signals from the server host could be passed in)
    // (UK postcode where available, else just their country).
    mapBand: (data) => {
      const where = data.location.region.name ?? data.location.zone ?? "your area";
      valueEl.textContent = where + ": " + data.carbonIntensity.value + " gCO2eq/kWh (" + data.carbonIntensity.band + ")";
      // generationMix is only ever present for NESO regional responses.
      const mix = [...(data.generationMix ?? [])].sort((a, b) => b.percentage - a.percentage);
      mixEl.hidden = mix.length === 0;
      mixListEl.replaceChildren(
        ...mix.map((entry) => {
          const li = document.createElement("li");
          li.textContent = entry.fuel + " " + entry.percentage + "%";
          return li;
        }),
      );
      responseEl.textContent = JSON.stringify(data, null, 2);
      // The widget doesn't request surplus, so fetch it here to show the full shape (GB only).
      const region = data.location.region.id;
      if (data.source === "neso" && region !== undefined) {
        fetch("/v2/intensity?surplus=true&regionid=" + region)
          .then((res) => (res.ok ? res.json() : undefined))
          .then((full) => {
            if (full) responseEl.textContent = JSON.stringify(full, null, 2);
          })
          .catch(() => {});
      }
      // Each source's licence asks for its credit wherever the data is shown.
      attributionEl.replaceChildren(
        ...(data.attribution ?? []).map((entry) => {
          const li = document.createElement("li");
          const small = document.createElement("small");
          const link = document.createElement("a");
          link.href = entry.licence;
          link.textContent = "licence";
          small.append(entry.text + " (", link, ")");
          li.append(small);
          return li;
        }),
      );
      if (liveQueryEl) {
        liveQueryEl.textContent = "zone=" + data.location.zone;
      }
      return data.carbonIntensity.band;
    },
  });

  // Static HTML can't know this deployment's own URL ahead of time.
  for (const el of document.querySelectorAll(".this-worker-url")) {
    el.textContent = location.origin;
  }
</script>

<h2>Try it</h2>
<pre>curl '<span class="this-worker-url">https://your-deployed-url.com</span>/v2/intensity?<span id="live-query">zone=FR</span>' \\
  -H 'Origin: https://your-allowed-site.example'</pre>
<p>
  Data endpoints (<code>/v2/*</code>) require the calling origin to be on this deployment's
  allowlist, to protect its own Electricity Maps quota - <a href="https://jackcarey.co.uk/contact/?subject=grid-aware">get in touch</a> to have yours added or <a href="https://github.com/jackcarey/grid-aware">deploy the code yourself</a>.
</p>

<h2>Use it on a page</h2>
<p>
  The <a href="https://jsr.io/@web-components/grid-aware">@web-components/grid-aware</a> package
  sets a <code>data-grid-aware</code> attribute on <code>&lt;html&gt;</code> reflecting the
  current intensity band, which your CSS and scripts can respond to:
</p>
<pre>&lt;script type="module"
        src="https://esm.sh/jsr/@web-components/grid-aware/browser"
        data-api-base-url="<span class="this-worker-url">https://your-deployed-url.com</span>"&gt;&lt;/script&gt;

&lt;style&gt;
  html[data-grid-aware="high"] video { display: none; }
&lt;/style&gt;</pre>
<p>
  This is a JS module, so it's deferred by the browser and the band gets applied
  after the page has already started rendering; it can flash default styling. To avoid that, a plain (non-module) blocking build is available to place early
  in <code>&lt;head&gt;</code>. It fetches synchronously and sets <code>data-grid-aware</code>
  before the rest of the page paints, at the cost of stalling the page load on the first request (a cached response is used on subsequent loads):
</p>
<pre>&lt;script src="<span class="this-worker-url">https://your-deployed-url.com</span>/grid-aware/blocking.js"
        data-api-base-url="<span class="this-worker-url">https://your-deployed-url.com</span>"&gt;&lt;/script&gt;</pre>

<h2>Schedule work for a cleaner time</h2>
<p>
  <code>/v2/suggest</code> returns when to start a job of a given length, as an ISO timestamp.
  The <a href="https://github.com/jackcarey/grid-aware/tree/main/integrations">integrations</a> in
  the repository use it to schedule work first and hold it until then, so nothing is skipped:
</p>
<ul>
  <li><a href="https://github.com/jackcarey/grid-aware/tree/main/integrations/jenkins">Jenkins plugin</a></li>
  <li><a href="https://github.com/jackcarey/grid-aware/tree/main/integrations/gate">Gate script</a> for cron and CI schedules</li>
  <li><a href="https://github.com/jackcarey/grid-aware/tree/main/integrations/docker-plugin">Docker plugin</a>
    and a <a href="https://github.com/jackcarey/grid-aware/tree/main/integrations/harness">Harness template</a></li>
  <li><a href="https://github.com/jackcarey/grid-aware/tree/main/examples">Examples</a> for Proxmox, GitHub Actions, GitLab CI, Forgejo and Kubernetes</li>
</ul>
`;
