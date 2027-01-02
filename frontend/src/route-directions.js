import { distanceMeters } from '../../shared/geo.ts'

// Place a bounded number of arrows along the actual ordered saved geometry.
// Never infer a direction from a fallback line between checkpoints.
export function routeDirectionMarkers(geometry, targetSpacing=90, maxMarkers=40){
  if(geometry?.source!=='recorded'||!Array.isArray(geometry.line)||geometry.line.length<2||!Number.isFinite(targetSpacing)||targetSpacing<=0||!Number.isInteger(maxMarkers)||maxMarkers<1)return []
  const segments=[]
  let total=0
  for(let i=1;i<geometry.line.length;i++){
    const a=geometry.line[i-1],b=geometry.line[i]
    const distance=distanceMeters(...a,...b)
    if(!Number.isFinite(distance)||distance<=0)continue
    const deltaLng=((b[1]-a[1]+540)%360)-180
    const angle=Math.atan2(deltaLng*Math.cos((a[0]+b[0])*Math.PI/360),b[0]-a[0])*180/Math.PI
    segments.push({a,b,distance,start:total,deltaLng,angle})
    total+=distance
  }
  if(total<15)return []
  const count=Math.min(maxMarkers,Math.max(1,Math.floor(total/targetSpacing)))
  const markers=[]
  let index=0
  for(let i=0;i<count;i++){
    const along=(i+.5)*total/count
    while(index<segments.length-1&&along>segments[index].start+segments[index].distance)index++
    const {a,b,distance,start,deltaLng,angle}=segments[index]
    const fraction=(along-start)/distance
    const lat=a[0]+(b[0]-a[0])*fraction,lng=((a[1]+deltaLng*fraction+540)%360)-180
    markers.push({point:[lat,lng],angle})
  }
  return markers
}
