import spec from '../../../../openapi.yaml?raw';

export const GET = () => new Response(spec, { headers: { 'Content-Type': 'application/yaml; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' } });
