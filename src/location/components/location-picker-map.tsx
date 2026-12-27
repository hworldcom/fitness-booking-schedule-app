"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { MAPLIBRE_WORKER_URL } from "../providers/maplibre";
import { OPENFREEMAP_STYLE_URL } from "../providers/openfreemap";

const BERLIN_CENTER = { latitude: 52.52, longitude: 13.405 };

export function LocationPickerMap({
  latitude,
  longitude,
  placePin = false,
  onMove,
  onUnavailable,
}: {
  latitude?: number;
  longitude?: number;
  placePin?: boolean;
  onMove: (
    coordinates: Readonly<{ latitude: number; longitude: number }>,
  ) => void;
  onUnavailable: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const initialPositionRef = useRef(
    latitude === undefined || longitude === undefined
      ? null
      : { latitude, longitude },
  );
  const [mapReady, setMapReady] = useState(false);
  const onMoveRef = useRef(onMove);
  const onUnavailableRef = useRef(onUnavailable);

  function movePin(position: maplibregl.LngLat) {
    const { lat, lng } = position.wrap();
    onMoveRef.current({ latitude: lat, longitude: lng });
  }

  useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);
  useEffect(() => {
    onUnavailableRef.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    if (!containerRef.current) return;
    let active = true;
    const initialPosition = initialPositionRef.current;
    const center = initialPosition ?? BERLIN_CENTER;
    try {
      maplibregl.setWorkerUrl(MAPLIBRE_WORKER_URL);
      const map = new maplibregl.Map({
        container: containerRef.current,
        style: OPENFREEMAP_STYLE_URL,
        center: [center.longitude, center.latitude],
        zoom: initialPosition ? 14 : 11,
        attributionControl: { compact: false },
        cooperativeGestures: true,
      });
      const marker = new maplibregl.Marker({ draggable: true });
      mapRef.current = map;
      markerRef.current = marker;
      map.addControl(
        new maplibregl.NavigationControl({ showCompass: false }),
        "top-right",
      );
      map
        .getCanvas()
        .setAttribute(
          "aria-label",
          placePin
            ? "Venue map. Use the arrow keys to move the map."
            : "Adjust the confirmed public location pin",
        );
      const handleDragEnd = () => movePin(marker.getLngLat());
      const handleClick = (event: maplibregl.MapMouseEvent) =>
        movePin(event.lngLat);
      const handleLoad = () => {
        if (placePin) map.on("click", handleClick);
        setMapReady(true);
      };
      const handleError = () => active && onUnavailableRef.current();
      marker.on("dragend", handleDragEnd);
      map.on("error", handleError);
      map.once("load", handleLoad);
      return () => {
        active = false;
        marker.off("dragend", handleDragEnd);
        map.off("click", handleClick);
        map.off("error", handleError);
        map.off("load", handleLoad);
        marker.remove();
        map.remove();
        markerRef.current = null;
        mapRef.current = null;
      };
    } catch {
      onUnavailableRef.current();
    }
  }, [placePin]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || latitude === undefined || longitude === undefined)
      return;
    marker.setLngLat([longitude, latitude]);
    if (!marker.getElement().isConnected) marker.addTo(map);
    if (!placePin) map.jumpTo({ center: [longitude, latitude] });
  }, [latitude, longitude, placePin]);

  const map = <div className="coach-location-picker-map" ref={containerRef} />;
  if (!placePin) return map;

  return (
    <>
      <p>Click or tap the map, or move it and use the map center.</p>
      <div className="coach-location-placement-map">
        {map}
        {mapReady && <span aria-hidden="true">+</span>}
      </div>
      <button
        className="button secondary"
        type="button"
        disabled={!mapReady}
        onClick={() => {
          if (mapRef.current) movePin(mapRef.current.getCenter());
        }}
      >
        Use map center
      </button>
    </>
  );
}
