import 'dotenv/config';

const headers = {
  'X-API-KEY': process.env.OPENSTATES_API_KEY,
};

const listUrl = 'https://v3.openstates.org/bills?jurisdiction=ma&per_page=1';
const listRes = await fetch(listUrl, { headers });
console.log('list status', listRes.status);
const listBody = await listRes.json();
console.dir(listBody, { depth: 3 });

const first = listBody.results?.[0] ?? listBody.data?.[0];
if (!first) {
  console.log('no first bill');
  process.exit(0);
}
const billId = first.id ?? first.identifier;
console.log('first bill id', billId);

const encodedId = encodeURIComponent(billId);
const detailRes = await fetch(
  `https://v3.openstates.org/bills/${encodedId}?include=actions&include=sponsorships`,
  {
  headers,
  }
);
console.log('detail status', detailRes.status);
const detail = await detailRes.json();
console.dir(detail, { depth: 3 });
