import type {
  DeliveryDistrict,
  DeliveryGovernorate,
  DeliveryHierarchyConfig,
  StoreDeliveryZone,
} from '../types/pos';

export interface GeoSelectionValue {
  governorate?: string;
  district?: string;
  village?: string;
  deliveryZoneId?: string;
}

export interface GeoTreeDistrict {
  id: string;
  name: string;
  governorateName: string;
  zones: StoreDeliveryZone[];
}

export interface GeoTreeGovernorate {
  id: string;
  name: string;
  districts: GeoTreeDistrict[];
}

export const FALLBACK_GOV_NAME = 'مناطق عامة';
export const FALLBACK_DIST_NAME = 'نطاق افتراضي';

export function normalizeGeoLabel(val?: string | null): string {
  return String(val || '').trim().replace(/\s+/g, ' ');
}

export function getZoneVillageName(zone?: Partial<StoreDeliveryZone> | null): string {
  return normalizeGeoLabel(zone?.village || zone?.name);
}

export function getZoneGovernorateName(zone?: Partial<StoreDeliveryZone> | null): string {
  return normalizeGeoLabel(zone?.governorate);
}

export function getZoneDistrictName(zone?: Partial<StoreDeliveryZone> | null): string {
  return normalizeGeoLabel(zone?.district);
}

/**
 * Builds a deterministic 3-level hierarchy tree (Governorate -> District/City -> Village/Zone)
 * combining explicitly defined TenantSettings.deliveryHierarchy items (including empty parents)
 * with any governorate/district names present on StoreDeliveryZone records.
 */
export function buildDeliveryLocationTree(
  zones: StoreDeliveryZone[],
  hierarchy?: DeliveryHierarchyConfig,
  opts?: { branchId?: string; activeOnly?: boolean }
): GeoTreeGovernorate[] {
  const govMap = new Map<string, { id: string; name: string; districts: Map<string, GeoTreeDistrict> }>();

  const ensureGov = (nameRaw: string, idHint?: string) => {
    const name = normalizeGeoLabel(nameRaw) || FALLBACK_GOV_NAME;
    const key = name.toLowerCase();
    let entry = govMap.get(key);
    if (!entry) {
      entry = {
        id: idHint || `gov_${key}`,
        name,
        districts: new Map(),
      };
      govMap.set(key, entry);
    }
    return entry;
  };

  const ensureDist = (govEntry: { id: string; name: string; districts: Map<string, GeoTreeDistrict> }, distRaw: string, idHint?: string) => {
    const name = normalizeGeoLabel(distRaw) || FALLBACK_DIST_NAME;
    const key = name.toLowerCase();
    let dEntry = govEntry.districts.get(key);
    if (!dEntry) {
      dEntry = {
        id: idHint || `dist_${govEntry.id}_${key}`,
        name,
        governorateName: govEntry.name,
        zones: [],
      };
      govEntry.districts.set(key, dEntry);
    }
    return dEntry;
  };

  const govIdToName = new Map<string, string>();
  const govs: DeliveryGovernorate[] = hierarchy?.governorates || [];
  const dists: DeliveryDistrict[] = hierarchy?.districts || [];

  for (const g of govs) {
    const clean = normalizeGeoLabel(g.name);
    if (!clean) continue;
    govIdToName.set(g.id, clean);
    ensureGov(clean, g.id);
  }

  for (const d of dists) {
    const parentGovName = govIdToName.get(d.governorateId);
    const cleanDist = normalizeGeoLabel(d.name);
    if (!parentGovName || !cleanDist) continue;
    const govEntry = ensureGov(parentGovName, d.governorateId);
    ensureDist(govEntry, cleanDist, d.id);
  }

  const scopedZones = (zones || []).filter((z) => {
    if (opts?.activeOnly && !z.active) return false;
    if (opts?.branchId && opts.branchId !== 'all' && z.branchId !== opts.branchId) return false;
    return true;
  });

  for (const z of scopedZones) {
    const govName = getZoneGovernorateName(z) || FALLBACK_GOV_NAME;
    const distName = getZoneDistrictName(z) || FALLBACK_DIST_NAME;
    const govEntry = ensureGov(govName, z.governorateId);
    const distEntry = ensureDist(govEntry, distName, z.districtId);
    distEntry.zones.push(z);
  }

  return Array.from(govMap.values()).map((g) => ({
    id: g.id,
    name: g.name,
    districts: Array.from(g.districts.values()),
  }));
}

export function getDistrictsForGovernorate(
  tree: GeoTreeGovernorate[],
  governorateName?: string
): GeoTreeDistrict[] {
  const normGov = normalizeGeoLabel(governorateName).toLowerCase();
  if (!normGov) {
    return tree.flatMap((g) => g.districts);
  }
  const gov = tree.find((g) => g.name.toLowerCase() === normGov);
  return gov ? gov.districts : [];
}

export function getZonesForDistrict(
  tree: GeoTreeGovernorate[],
  governorateName?: string,
  districtName?: string
): StoreDeliveryZone[] {
  const normDist = normalizeGeoLabel(districtName).toLowerCase();
  const districts = getDistrictsForGovernorate(tree, governorateName);
  if (!normDist) {
    return districts.flatMap((d) => d.zones);
  }
  return districts.filter((d) => d.name.toLowerCase() === normDist).flatMap((d) => d.zones);
}

/**
 * Resolves normalized geo hierarchy fields from a customer, installment plan, order, rep, or address.
 * Always falls back to the linked StoreDeliveryZone if explicit fields are missing or outdated.
 */
export function resolveEntityGeo(
  entity: {
    deliveryZoneId?: string;
    zoneId?: string;
    customerDeliveryZoneId?: string;
    governorate?: string;
    customerGovernorate?: string;
    zoneGovernorate?: string;
    district?: string;
    customerDistrict?: string;
    zoneDistrict?: string;
    village?: string;
    customerVillage?: string;
    zoneVillage?: string;
    zoneName?: string;
    address?: string;
    customerAddress?: string;
  } | null | undefined,
  zones: StoreDeliveryZone[]
): {
  deliveryZoneId: string;
  governorate: string;
  district: string;
  village: string;
  address: string;
  zone?: StoreDeliveryZone;
} {
  if (!entity) {
    return { deliveryZoneId: '', governorate: '', district: '', village: '', address: '' };
  }
  const rawZoneId = normalizeGeoLabel(
    entity.deliveryZoneId || entity.customerDeliveryZoneId || entity.zoneId
  );
  const rawGov = normalizeGeoLabel(
    entity.governorate || entity.customerGovernorate || entity.zoneGovernorate
  );
  const rawDist = normalizeGeoLabel(
    entity.district || entity.customerDistrict || entity.zoneDistrict
  );
  const rawVil = normalizeGeoLabel(
    entity.village || entity.customerVillage || entity.zoneVillage || entity.zoneName
  );
  const rawAddr = normalizeGeoLabel(entity.address || entity.customerAddress);

  let matchedZone = rawZoneId ? zones.find((z) => z.id === rawZoneId) : undefined;
  if (!matchedZone && rawVil) {
    matchedZone = zones.find((z) => {
      const zVil = getZoneVillageName(z).toLowerCase();
      if (zVil !== rawVil.toLowerCase()) return false;
      if (rawGov && getZoneGovernorateName(z).toLowerCase() !== rawGov.toLowerCase()) return false;
      if (rawDist && getZoneDistrictName(z).toLowerCase() !== rawDist.toLowerCase()) return false;
      return true;
    });
  }

  return {
    deliveryZoneId: matchedZone?.id || rawZoneId,
    governorate: getZoneGovernorateName(matchedZone) || rawGov,
    district: getZoneDistrictName(matchedZone) || rawDist,
    village: getZoneVillageName(matchedZone) || rawVil,
    address: rawAddr,
    zone: matchedZone,
  };
}

export function formatGeoPath(
  geo: { governorate?: string; district?: string; village?: string },
  separator = ' - '
): string {
  const parts = [
    normalizeGeoLabel(geo.governorate),
    normalizeGeoLabel(geo.district),
    normalizeGeoLabel(geo.village),
  ].filter(Boolean);
  return parts.join(separator);
}

export function formatCustomerReceiptLocation(
  entity: Parameters<typeof resolveEntityGeo>[0],
  zones: StoreDeliveryZone[]
): { geoPath: string; address: string; combined: string } {
  const resolved = resolveEntityGeo(entity, zones);
  const geoPath = formatGeoPath(resolved, ' - ');
  const address = resolved.address;
  const combined = [geoPath, address].filter(Boolean).join(' | ');
  return { geoPath, address, combined };
}

export function matchesGeoFilter(
  entity: Parameters<typeof resolveEntityGeo>[0],
  filters: {
    governorate?: string;
    district?: string;
    village?: string;
    deliveryZoneId?: string;
  },
  zones: StoreDeliveryZone[]
): boolean {
  const govFilter = normalizeGeoLabel(filters.governorate).toLowerCase();
  const distFilter = normalizeGeoLabel(filters.district).toLowerCase();
  const vilFilter = normalizeGeoLabel(filters.village).toLowerCase();
  const zoneIdFilter = normalizeGeoLabel(filters.deliveryZoneId);

  if (!govFilter && !distFilter && !vilFilter && !zoneIdFilter) {
    return true;
  }

  const resolved = resolveEntityGeo(entity, zones);

  if (govFilter && resolved.governorate.toLowerCase() !== govFilter) {
    return false;
  }
  if (distFilter && resolved.district.toLowerCase() !== distFilter) {
    return false;
  }
  if (zoneIdFilter) {
    if (resolved.deliveryZoneId === zoneIdFilter) return true;
    const filterZone = zones.find((z) => z.id === zoneIdFilter);
    const filterVil = getZoneVillageName(filterZone).toLowerCase();
    if (!filterVil || resolved.village.toLowerCase() !== filterVil) {
      return false;
    }
  }
  if (vilFilter && resolved.village.toLowerCase() !== vilFilter) {
    return false;
  }
  return true;
}

/**
 * Ensures any Excel-imported or manually typed governorate/district names exist in DeliveryHierarchyConfig.
 */
export function mergeHierarchyWithNames(
  existing: DeliveryHierarchyConfig | undefined,
  entries: Array<{ governorate?: string; district?: string }>
): DeliveryHierarchyConfig {
  const governorates: DeliveryGovernorate[] = [...(existing?.governorates || [])];
  const districts: DeliveryDistrict[] = [...(existing?.districts || [])];

  for (const item of entries) {
    const govName = normalizeGeoLabel(item.governorate);
    const distName = normalizeGeoLabel(item.district);
    if (!govName) continue;
    let gov = governorates.find((g) => g.name.trim().toLowerCase() === govName.toLowerCase());
    if (!gov) {
      gov = {
        id: `gov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: govName,
      };
      governorates.push(gov);
    }
    if (distName) {
      const distExists = districts.some(
        (d) => d.governorateId === gov!.id && d.name.trim().toLowerCase() === distName.toLowerCase()
      );
      if (!distExists) {
        districts.push({
          id: `dist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          governorateId: gov.id,
          name: distName,
        });
      }
    }
  }

  return { governorates, districts };
}
