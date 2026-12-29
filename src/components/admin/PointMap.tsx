import { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { getSetting } from '@/lib/settings';
import type { Point } from '@/lib/cepGeo';

/** Mapa pequeno com um pino que o admin arrasta para acertar o ponto */
export default function PointMap({ point, onMove }: { point: Point; onMove: (p: Point) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const pin = useRef<mapboxgl.Marker | null>(null);
  const move = useRef(onMove);
  const latest = useRef(point);
  move.current = onMove;
  latest.current = point;

  useEffect(() => {
    let alive = true;
    (async () => {
      const token = await getSetting('mapbox_token', '');
      if (!alive || !box.current || !token) return;
      mapboxgl.accessToken = token;
      const at: [number, number] = [latest.current.lng, latest.current.lat];
      const m = new mapboxgl.Map({
        container: box.current, style: 'mapbox://styles/mapbox/streets-v12', center: at, zoom: 16,
        pitchWithRotate: false, cooperativeGestures: true,
        locale: {
          'ScrollZoomBlocker.CtrlMessage': 'Use Ctrl + rolagem para aproximar',
          'ScrollZoomBlocker.CmdMessage': 'Use ⌘ + rolagem para aproximar',
          'TouchPanBlocker.Message': 'Use dois dedos para mover o mapa',
        },
      });
      m.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
      const mk = new mapboxgl.Marker({ color: '#FF5C0A', draggable: true }).setLngLat(at).addTo(m);
      mk.on('dragend', () => {
        const p = mk.getLngLat();
        move.current({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) });
      });
      map.current = m;
      pin.current = mk;
    })();
    return () => { alive = false; map.current?.remove(); map.current = null; pin.current = null; };
  }, []);

  useEffect(() => {
    pin.current?.setLngLat([point.lng, point.lat]);
    map.current?.easeTo({ center: [point.lng, point.lat], duration: 400 });
  }, [point.lat, point.lng]);

  return <div ref={box} className="h-56 w-full overflow-hidden rounded-xl border border-ofc-line" />;
}
