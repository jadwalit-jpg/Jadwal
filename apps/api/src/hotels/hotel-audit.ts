/**
 * What the audit log keeps for a change under /admin/hotels or
 * /vendor/hotels. Used by both audit interceptors.
 *
 * The row's entityId is the hotel. A change to one room type or one closed
 * period must also say which one, so the ids from the route go in front of
 * the request body: in front, because the text is cut at 1000 characters and
 * the ids must survive the cut. Routes outside /hotels get their body back
 * unchanged.
 */
export function hotelAuditDetails(
  route: string,
  params: Record<string, unknown> | undefined,
  body: unknown,
): unknown {
  if (!route.includes('/hotels')) return body;
  const ids: Record<string, unknown> = {};
  if (params?.roomTypeId) ids.roomTypeId = params.roomTypeId;
  if (params?.blockId) ids.blockId = params.blockId;
  if (Object.keys(ids).length === 0) return body;
  const sent = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  // The ids of the route are written last as well, so a body that carries a
  // key of the same name cannot replace them.
  return { ...ids, ...sent, ...ids };
}
