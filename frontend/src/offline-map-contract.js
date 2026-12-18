export function manifestError(message){return Object.assign(new Error(message),{nob:true})}

export function validBounds(b){return Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[0]>=-180&&b[2]<=180&&b[1]>=-85.051129&&b[3]<=85.051129&&b[0]<b[2]&&b[1]<b[3]}

export function validateMapManifest(m){
  const limit=64*1024*1024
  if(!m||m.schema!==1||m.region!=='bengaluru'||typeof m.revision!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(m.revision)||m.format!=='pmtiles-v3-mvt'||m.layerSchema!=='protomaps-v4')throw manifestError('Unsupported offline map release.')
  if(!validBounds(m.bounds)||!Number.isInteger(m.minZoom)||!Number.isInteger(m.maxZoom)||m.minZoom<0||m.maxZoom>22||m.minZoom>m.maxZoom)throw manifestError('Invalid map coverage.')
  if(!Number.isSafeInteger(m.bytes)||m.bytes<127||m.bytes>limit||typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/.test(m.sha256))throw manifestError('Invalid map size or integrity metadata.')
  // Only a first-party, immutable, content-addressed object. No user-controlled hosts.
  const path='/maps/bengaluru/'+m.revision+'/'+m.sha256+'.pmtiles'
  if(m.path!==path||m.attribution!=='© OpenStreetMap contributors'||m.license!=='ODbL-1.0'||typeof m.sourceDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(m.sourceDate)||!Number.isFinite(Date.parse(m.sourceDate))||new Date(m.sourceDate).toISOString().slice(0,10)!==m.sourceDate)throw manifestError('Invalid map provenance or archive path.')
  return {schema:1,region:m.region,revision:m.revision,format:m.format,layerSchema:m.layerSchema,bounds:[...m.bounds],minZoom:m.minZoom,maxZoom:m.maxZoom,bytes:m.bytes,sha256:m.sha256,path,attribution:m.attribution,license:m.license,sourceDate:m.sourceDate}
}

export function coversWalk(manifest,points){
  const [w,s,e,n]=manifest.bounds
  return Array.isArray(points)&&points.length>0&&points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>=s&&p[0]<=n&&p[1]>=w&&p[1]<=e)
}

export function createLocalMapSource(manifest,blob){
  const m=validateMapManifest(manifest)
  if(!blob||blob.size!==m.bytes||typeof blob.slice!=='function')throw manifestError('Offline map file is incomplete.')
  // PMTiles Source interface. Caller must verify SHA-256 and actual header
  // before opening this source. No fetch fallback: offline reads stay local.
  return {
    getKey:()=> 'nob-map:'+m.region+':'+m.sha256,
    async getBytes(offset,length,signal){
      if(signal?.aborted)throw signal.reason||manifestError('Map read cancelled.')
      if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<=0||offset>=blob.size||length>16*1024*1024)throw manifestError('Invalid map range.')
      // PMTiles may request its initial 16KB read from a smaller archive.
      const end=Math.min(blob.size,offset+length)
      const data=await blob.slice(offset,end).arrayBuffer()
      if(signal?.aborted)throw signal.reason||manifestError('Map read cancelled.')
      if(data.byteLength!==end-offset)throw manifestError('Incomplete map range.')
      return {data}
    },
  }
}
