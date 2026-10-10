import { Link } from 'react-router-dom';
export default function Brand({ light = false }) { return <Link className={`brand ${light ? 'brand-light' : ''}`} to="/"><span className="brand-mark">♞</span><span>Gambit Guild</span></Link>; }
