import * as React from "react";

/** Whether names link to member pages: false for a reader without the directory (the guest tier), whose links would 404. */
export const ProfileLinks = React.createContext(true);
