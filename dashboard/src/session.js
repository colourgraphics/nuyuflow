import { createContext, useContext } from 'react';

// The signed-in user, as returned by /api/me: { email, name, pages: ['stats'|'sales'], canChange, isAdmin }
export const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);
export const can = (me, page) => !!me && (me.isAdmin || (me.pages || []).includes(page));
