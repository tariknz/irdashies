/**
 * Whether irDashies estimates LMU ranks from the results on the local disk.
 *
 * On, unlike RACEOS_ENABLED (raceos/enabled.ts), and the difference is the
 * whole point: this reads only files LMU has already written under its own
 * UserData directory on the user's machine. Nothing is sent anywhere, no
 * Steam ticket is minted and no game backend is called, so it is outside
 * Studio 397's November 2026 statement, which targets tools that relay the
 * player's Steam authorisation to LMU's services -- the reason RaceOS is off.
 *
 * An estimate is not the official rank: the formula is ours, published in
 * model.ts, and labelled as estimated wherever the user meets it.
 */
export const LMU_LOCAL_RATINGS_ENABLED = true;
