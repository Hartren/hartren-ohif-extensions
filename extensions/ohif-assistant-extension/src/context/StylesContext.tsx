import { useContext, createContext, Dispatch, SetStateAction } from "react";
import { Styles } from "../utils/types";

type StylesContextType = {
	styles: Styles;
	setStyles: Dispatch<SetStateAction<Styles>>;
}
const StylesContext = createContext<StylesContextType>({ styles: {}, setStyles: () => null });
const useStyles = () => useContext(StylesContext);

export {
	StylesContext,
	useStyles
};