export default async function fetch(url) {
  const { hostname, searchParams } = new URL(url);
  if (hostname === 'static-maps.yandex.ru') {
    return new Response('image', { headers: { 'Content-Type': 'image/png' } });
  }
  const query = searchParams.get('geocode');
  if (query === 'fail') throw new Error('request failed ' + url);
  const GeoObject = {
    Point: { pos: '37 55' },
    metaDataProperty: { GeocoderMetaData: { text: query, Address: { Components: [] } } }
  };
  return Response.json({ response: { GeoObjectCollection: { featureMember: [{ GeoObject }] } } });
}
