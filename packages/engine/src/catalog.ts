// Aircraft types: names, families and true sizes. Ports the identity half of js/types.js; which model is drawn for a
// type is said by the models themselves, so a filter or a label never depends on it.
import type { CatalogType } from '@msp-live/model'

export interface TypeFamily { id: string; name: string; types: string[] }
export interface TypeInfo {
  known: boolean
  type: string                         // the code as sent, in capitals; '' for none
  name: string                         // for an unknown type, the code or 'Unknown type'
  family?: string; familyName?: string
  generic: string                      // 'narrowbody'; from the size category when the type is unknown
  engines?: number; layout?: CatalogType['layout']
  lengthM?: number; spanM?: number
}
export interface Catalog {
  types: ReadonlyMap<string, CatalogType>
  families: TypeFamily[]               // 14, in the order the picker shows them
  info(typeCode: string | undefined, category?: string): TypeInfo
}

type Row = [type: string, name: string, family: string, generic: string, engines: number, layout: CatalogType['layout'], lengthM: number, spanM: number]
const ROWS: Row[] = [
  // Airbus A320 family
  ['A318', 'Airbus A318', 'A320', 'narrowbody', 2, 'wing', 31.4, 34.1],
  ['A319', 'Airbus A319', 'A320', 'narrowbody', 2, 'wing', 33.8, 35.8],
  ['A320', 'Airbus A320', 'A320', 'narrowbody', 2, 'wing', 37.6, 35.8],
  ['A321', 'Airbus A321', 'A320', 'narrowbody', 2, 'wing', 44.5, 35.8],
  ['A19N', 'Airbus A319neo', 'A320', 'narrowbody', 2, 'wing', 33.8, 35.8],
  ['A20N', 'Airbus A320neo', 'A320', 'narrowbody', 2, 'wing', 37.6, 35.8],
  ['A21N', 'Airbus A321neo', 'A320', 'narrowbody', 2, 'wing', 44.5, 35.8],
  // Boeing 737
  ['B734', 'Boeing 737-400', 'B737', 'narrowbody', 2, 'wing', 36.4, 28.9],
  ['B737', 'Boeing 737-700', 'B737', 'narrowbody', 2, 'wing', 33.6, 35.8],
  ['B738', 'Boeing 737-800', 'B737', 'narrowbody', 2, 'wing', 39.5, 35.8],
  ['B739', 'Boeing 737-900', 'B737', 'narrowbody', 2, 'wing', 42.1, 35.8],
  ['B37M', 'Boeing 737 MAX 7', 'B737', 'narrowbody', 2, 'wing', 35.6, 35.9],
  ['B38M', 'Boeing 737 MAX 8', 'B737', 'narrowbody', 2, 'wing', 39.5, 35.9],
  ['B39M', 'Boeing 737 MAX 9', 'B737', 'narrowbody', 2, 'wing', 42.2, 35.9],
  ['B3XM', 'Boeing 737 MAX 10', 'B737', 'narrowbody', 2, 'wing', 43.8, 35.9],
  // Airbus A220
  ['BCS1', 'Airbus A220-100', 'A220', 'narrowbody', 2, 'wing', 35, 35.1],
  ['BCS3', 'Airbus A220-300', 'A220', 'narrowbody', 2, 'wing', 38.7, 35.1],
  // Bombardier CRJ
  ['CRJ1', 'Bombardier CRJ100', 'CRJ', 'regional', 2, 'rear', 26.8, 21.2],
  ['CRJ2', 'Bombardier CRJ200', 'CRJ', 'regional', 2, 'rear', 26.8, 21.2],
  ['CRJ7', 'Bombardier CRJ700', 'CRJ', 'regional', 2, 'rear', 32.5, 23.2],
  ['CRJ9', 'Bombardier CRJ900', 'CRJ', 'regional', 2, 'rear', 36.2, 24.9],
  ['CRJX', 'Bombardier CRJ1000', 'CRJ', 'regional', 2, 'rear', 39.1, 26.2],
  // Embraer E-Jets and ERJ
  ['E170', 'Embraer 170', 'EJET', 'narrowbody', 2, 'wing', 29.9, 26],
  ['E75S', 'Embraer 175 (short wing)', 'EJET', 'narrowbody', 2, 'wing', 31.7, 26],
  ['E75L', 'Embraer 175 (long wing)', 'EJET', 'narrowbody', 2, 'wing', 31.7, 28.7],
  ['E190', 'Embraer 190', 'EJET', 'narrowbody', 2, 'wing', 36.2, 28.7],
  ['E195', 'Embraer 195', 'EJET', 'narrowbody', 2, 'wing', 38.7, 28.7],
  ['E290', 'Embraer 190-E2', 'EJET', 'narrowbody', 2, 'wing', 36.3, 33.7],
  ['E295', 'Embraer 195-E2', 'EJET', 'narrowbody', 2, 'wing', 41.5, 35.1],
  ['E135', 'Embraer ERJ 135', 'ERJ', 'regional', 2, 'rear', 26.3, 20],
  ['E145', 'Embraer ERJ 145', 'ERJ', 'regional', 2, 'rear', 29.9, 20],
  ['E45X', 'Embraer ERJ 145XR', 'ERJ', 'regional', 2, 'rear', 29.9, 21],
  // Other narrowbodies
  ['B712', 'Boeing 717', 'DC9', 'regional', 2, 'rear', 37.8, 28.4],
  ['MD82', 'McDonnell Douglas MD-82', 'DC9', 'regional', 2, 'rear', 45.1, 32.9],
  ['MD83', 'McDonnell Douglas MD-83', 'DC9', 'regional', 2, 'rear', 45.1, 32.9],
  ['MD88', 'McDonnell Douglas MD-88', 'DC9', 'regional', 2, 'rear', 45.1, 32.9],
  ['MD90', 'McDonnell Douglas MD-90', 'DC9', 'regional', 2, 'rear', 46.5, 32.9],
  ['F100', 'Fokker 100', 'FOKKER', 'regional', 2, 'rear', 35.5, 28.1],
  ['B752', 'Boeing 757-200', 'B757', 'narrowbody', 2, 'wing', 47.3, 38],
  ['B753', 'Boeing 757-300', 'B757', 'narrowbody', 2, 'wing', 54.4, 38],
  // Widebodies
  ['A306', 'Airbus A300-600', 'WIDE', 'widebody', 2, 'wing', 54.1, 44.8],
  ['A332', 'Airbus A330-200', 'WIDE', 'widebody', 2, 'wing', 58.8, 60.3],
  ['A333', 'Airbus A330-300', 'WIDE', 'widebody', 2, 'wing', 63.7, 60.3],
  ['A338', 'Airbus A330-800', 'WIDE', 'widebody', 2, 'wing', 58.8, 64],
  ['A339', 'Airbus A330-900', 'WIDE', 'widebody', 2, 'wing', 63.7, 64],
  ['A359', 'Airbus A350-900', 'WIDE', 'widebody', 2, 'wing', 66.8, 64.8],
  ['A35K', 'Airbus A350-1000', 'WIDE', 'widebody', 2, 'wing', 73.8, 64.8],
  ['B762', 'Boeing 767-200', 'WIDE', 'widebody', 2, 'wing', 48.5, 47.6],
  ['B763', 'Boeing 767-300', 'WIDE', 'widebody', 2, 'wing', 54.9, 47.6],
  ['B764', 'Boeing 767-400', 'WIDE', 'widebody', 2, 'wing', 61.4, 51.9],
  ['B772', 'Boeing 777-200', 'WIDE', 'widebody', 2, 'wing', 63.7, 60.9],
  ['B77L', 'Boeing 777-200LR / 777F', 'WIDE', 'widebody', 2, 'wing', 63.7, 64.8],
  ['B77W', 'Boeing 777-300ER', 'WIDE', 'widebody', 2, 'wing', 73.9, 64.8],
  ['B778', 'Boeing 777-8', 'WIDE', 'widebody', 2, 'wing', 70.9, 71.8],
  ['B779', 'Boeing 777-9', 'WIDE', 'widebody', 2, 'wing', 76.7, 71.8],
  ['B788', 'Boeing 787-8', 'WIDE', 'widebody', 2, 'wing', 56.7, 60.1],
  ['B789', 'Boeing 787-9', 'WIDE', 'widebody', 2, 'wing', 62.8, 60.1],
  ['B78X', 'Boeing 787-10', 'WIDE', 'widebody', 2, 'wing', 68.3, 60.1],
  ['B744', 'Boeing 747-400', 'WIDE', 'widebody4', 4, 'wing', 70.7, 64.4],
  ['B748', 'Boeing 747-8', 'WIDE', 'widebody4', 4, 'wing', 76.3, 68.4],
  ['A343', 'Airbus A340-300', 'WIDE', 'widebody4', 4, 'wing', 63.7, 60.3],
  ['A346', 'Airbus A340-600', 'WIDE', 'widebody4', 4, 'wing', 75.4, 63.5],
  ['A388', 'Airbus A380-800', 'WIDE', 'widebody4', 4, 'wing', 72.7, 79.8],
  ['C17', 'Boeing C-17 Globemaster III', 'WIDE', 'widebody4', 4, 'wing', 53, 51.8],
  ['MD11', 'McDonnell Douglas MD-11', 'WIDE', 'widebody3', 3, 'tail3', 61.2, 51.7],
  ['DC10', 'McDonnell Douglas DC-10', 'WIDE', 'widebody3', 3, 'tail3', 55.5, 50.4],
  ['L101', 'Lockheed L-1011 TriStar', 'WIDE', 'widebody3', 3, 'tail3', 54.2, 47.3],
  // Turboprops
  ['DH8A', 'De Havilland Canada Dash 8-100', 'TPROP', 'turboprop', 2, 'prop', 22.3, 25.9],
  ['DH8B', 'De Havilland Canada Dash 8-200', 'TPROP', 'turboprop', 2, 'prop', 22.3, 25.9],
  ['DH8C', 'De Havilland Canada Dash 8-300', 'TPROP', 'turboprop', 2, 'prop', 25.7, 27.4],
  ['DH8D', 'De Havilland Canada Dash 8-400', 'TPROP', 'turboprop', 2, 'prop', 32.8, 28.4],
  ['AT43', 'ATR 42-300', 'TPROP', 'turboprop', 2, 'prop', 22.7, 24.6],
  ['AT45', 'ATR 42-500', 'TPROP', 'turboprop', 2, 'prop', 22.7, 24.6],
  ['AT72', 'ATR 72', 'TPROP', 'turboprop', 2, 'prop', 27.2, 27],
  ['AT75', 'ATR 72-500', 'TPROP', 'turboprop', 2, 'prop', 27.2, 27],
  ['AT76', 'ATR 72-600', 'TPROP', 'turboprop', 2, 'prop', 27.2, 27],
  ['SF34', 'Saab 340', 'TPROP', 'turboprop', 2, 'prop', 19.7, 21.4],
  ['JS41', 'BAe Jetstream 41', 'TPROP', 'turboprop', 2, 'prop', 19.3, 18.3],
  ['D328', 'Dornier 328', 'TPROP', 'turboprop', 2, 'prop', 21.3, 21],
  ['B190', 'Beechcraft 1900', 'TPROP', 'turboprop', 2, 'prop', 17.6, 17.7],
  ['BE20', 'Beechcraft King Air 200', 'TPROP', 'turboprop', 2, 'prop', 13.3, 16.6],
  ['BE30', 'Beechcraft King Air 300', 'TPROP', 'turboprop', 2, 'prop', 14.2, 17.7],
  ['B350', 'Beechcraft King Air 350', 'TPROP', 'turboprop', 2, 'prop', 14.2, 17.7],
  ['BE9L', 'Beechcraft King Air 90', 'TPROP', 'turboprop', 2, 'prop', 10.8, 15.3],
  ['BE99', 'Beechcraft 99', 'TPROP', 'turboprop', 2, 'prop', 13.6, 14],
  ['C404', 'Cessna 404 Titan', 'TPROP', 'turboprop', 2, 'prop', 12, 14],
  ['C441', 'Cessna Conquest II', 'TPROP', 'turboprop', 2, 'prop', 11.9, 15],
  ['SW4', 'Fairchild Metro', 'TPROP', 'turboprop', 2, 'prop', 18.1, 17.4],
  ['MU2', 'Mitsubishi MU-2', 'TPROP', 'turboprop', 2, 'prop', 12, 11.9],
  ['PC12', 'Pilatus PC-12', 'TPROP', 'light', 1, 'nose', 14.4, 16.3],
  ['C208', 'Cessna 208 Caravan', 'TPROP', 'light', 1, 'nose', 11.5, 15.9],
  ['TBM7', 'Daher TBM 700', 'TPROP', 'light', 1, 'nose', 10.6, 12.8],
  ['TBM8', 'Daher TBM 850', 'TPROP', 'light', 1, 'nose', 10.6, 12.8],
  ['TBM9', 'Daher TBM 900', 'TPROP', 'light', 1, 'nose', 10.7, 12.8],
  ['P46T', 'Piper PA-46 Meridian', 'TPROP', 'light', 1, 'nose', 8.8, 13.1],
  // Business jets
  ['CL30', 'Bombardier Challenger 300', 'BIZ', 'bizjet', 2, 'rear', 20.9, 19.5],
  ['CL35', 'Bombardier Challenger 350', 'BIZ', 'bizjet', 2, 'rear', 20.9, 21],
  ['CL60', 'Bombardier Challenger 600 series', 'BIZ', 'bizjet', 2, 'rear', 20.9, 19.6],
  ['C25A', 'Cessna Citation CJ2', 'BIZ', 'bizjet', 2, 'rear', 14.5, 15.1],
  ['C25B', 'Cessna Citation CJ3', 'BIZ', 'bizjet', 2, 'rear', 15.6, 16.3],
  ['C25C', 'Cessna Citation CJ4', 'BIZ', 'bizjet', 2, 'rear', 16.3, 15.5],
  ['C25M', 'Cessna Citation M2', 'BIZ', 'bizjet', 2, 'rear', 13, 14.4],
  ['C510', 'Cessna Citation Mustang', 'BIZ', 'bizjet', 2, 'rear', 12.4, 13.2],
  ['C525', 'Cessna CitationJet', 'BIZ', 'bizjet', 2, 'rear', 13, 14.3],
  ['C550', 'Cessna Citation II', 'BIZ', 'bizjet', 2, 'rear', 14.4, 15.9],
  ['C560', 'Cessna Citation V', 'BIZ', 'bizjet', 2, 'rear', 14.9, 15.9],
  ['C56X', 'Cessna Citation Excel', 'BIZ', 'bizjet', 2, 'rear', 16, 17],
  ['C650', 'Cessna Citation III', 'BIZ', 'bizjet', 2, 'rear', 16.9, 16.3],
  ['C680', 'Cessna Citation Sovereign', 'BIZ', 'bizjet', 2, 'rear', 19.4, 19.3],
  ['C68A', 'Cessna Citation Latitude', 'BIZ', 'bizjet', 2, 'rear', 19, 22],
  ['C700', 'Cessna Citation Longitude', 'BIZ', 'bizjet', 2, 'rear', 22.3, 20.6],
  ['C750', 'Cessna Citation X', 'BIZ', 'bizjet', 2, 'rear', 22, 19.4],
  ['E50P', 'Embraer Phenom 100', 'BIZ', 'bizjet', 2, 'rear', 12.8, 12.3],
  ['E55P', 'Embraer Phenom 300', 'BIZ', 'bizjet', 2, 'rear', 15.6, 15.9],
  ['E545', 'Embraer Legacy 450', 'BIZ', 'bizjet', 2, 'rear', 19.7, 20.3],
  ['E550', 'Embraer Legacy 500', 'BIZ', 'bizjet', 2, 'rear', 20.7, 20.3],
  ['GLF4', 'Gulfstream IV', 'BIZ', 'bizjet', 2, 'rear', 26.9, 23.7],
  ['GLF5', 'Gulfstream V', 'BIZ', 'bizjet', 2, 'rear', 29.4, 28.5],
  ['GLF6', 'Gulfstream G650', 'BIZ', 'bizjet', 2, 'rear', 30.4, 30.4],
  ['GA5C', 'Gulfstream G500', 'BIZ', 'bizjet', 2, 'rear', 27.8, 26.3], // these two were Grumman light aircraft in the old table
  ['GA6C', 'Gulfstream G600', 'BIZ', 'bizjet', 2, 'rear', 29.3, 28.7],
  ['GALX', 'Gulfstream G200', 'BIZ', 'bizjet', 2, 'rear', 18.9, 17.7],
  ['G280', 'Gulfstream G280', 'BIZ', 'bizjet', 2, 'rear', 20.4, 19.2],
  ['GLEX', 'Bombardier Global Express', 'BIZ', 'bizjet', 2, 'rear', 30.3, 28.7],
  ['GL5T', 'Bombardier Global 5000', 'BIZ', 'bizjet', 2, 'rear', 29.5, 28.7],
  ['GL7T', 'Bombardier Global 7500', 'BIZ', 'bizjet', 2, 'rear', 33.8, 31.7],
  ['LJ35', 'Learjet 35', 'BIZ', 'bizjet', 2, 'rear', 14.8, 12],
  ['LJ45', 'Learjet 45', 'BIZ', 'bizjet', 2, 'rear', 17.7, 14.6],
  ['LJ55', 'Learjet 55', 'BIZ', 'bizjet', 2, 'rear', 16.8, 13.4],
  ['LJ60', 'Learjet 60', 'BIZ', 'bizjet', 2, 'rear', 17.9, 13.4],
  ['LJ75', 'Learjet 75', 'BIZ', 'bizjet', 2, 'rear', 17.7, 15.5],
  ['FA50', 'Dassault Falcon 50', 'BIZ', 'bizjet', 3, 'tail3', 18.5, 18.9],
  ['FA7X', 'Dassault Falcon 7X', 'BIZ', 'bizjet', 3, 'tail3', 23.2, 26.2],
  ['FA8X', 'Dassault Falcon 8X', 'BIZ', 'bizjet', 3, 'tail3', 24.5, 26.3],
  ['F900', 'Dassault Falcon 900', 'BIZ', 'bizjet', 3, 'tail3', 20.2, 19.3],
  ['F2TH', 'Dassault Falcon 2000', 'BIZ', 'bizjet', 2, 'rear', 20.2, 19.3],
  ['H25B', 'Hawker 800', 'BIZ', 'bizjet', 2, 'rear', 15.6, 15.7],
  ['BE40', 'Beechjet 400', 'BIZ', 'bizjet', 2, 'rear', 14.8, 13.3],
  ['PRM1', 'Beechcraft Premier I', 'BIZ', 'bizjet', 2, 'rear', 14, 13.6],
  ['PC24', 'Pilatus PC-24', 'BIZ', 'bizjet', 2, 'rear', 16.9, 17],
  ['HDJT', 'Honda HA-420 HondaJet', 'BIZ', 'bizjet', 2, 'rear', 13, 12.1],
  ['SF50', 'Cirrus Vision Jet', 'BIZ', 'bizjet', 1, 'rear', 9.4, 11.8],
  ['EA50', 'Eclipse 500', 'BIZ', 'bizjet', 2, 'rear', 10.1, 11.4],
  // Light aircraft: pistons. The twins are drawn as the single-engine shape, an approximation.
  ['C150', 'Cessna 150', 'LIGHT', 'light', 1, 'nose', 7.3, 10.2],
  ['C152', 'Cessna 152', 'LIGHT', 'light', 1, 'nose', 7.3, 10.2],
  ['C170', 'Cessna 170', 'LIGHT', 'light', 1, 'nose', 7.6, 10.9],
  ['C172', 'Cessna 172', 'LIGHT', 'light', 1, 'nose', 8.3, 11],
  ['C72R', 'Cessna 172RG', 'LIGHT', 'light', 1, 'nose', 8.2, 10.9],
  ['C175', 'Cessna 175', 'LIGHT', 'light', 1, 'nose', 8.1, 10.9],
  ['C177', 'Cessna 177 Cardinal', 'LIGHT', 'light', 1, 'nose', 8.4, 10.8],
  ['C77R', 'Cessna 177RG', 'LIGHT', 'light', 1, 'nose', 8.4, 10.8],
  ['C180', 'Cessna 180', 'LIGHT', 'light', 1, 'nose', 7.8, 11],
  ['C182', 'Cessna 182', 'LIGHT', 'light', 1, 'nose', 8.8, 11],
  ['C82R', 'Cessna 182RG', 'LIGHT', 'light', 1, 'nose', 8.8, 11],
  ['C82S', 'Cessna 182 Skylane (T)', 'LIGHT', 'light', 1, 'nose', 8.8, 11],
  ['C82T', 'Cessna T182', 'LIGHT', 'light', 1, 'nose', 8.8, 11],
  ['C185', 'Cessna 185', 'LIGHT', 'light', 1, 'nose', 7.8, 10.9],
  ['C206', 'Cessna 206', 'LIGHT', 'light', 1, 'nose', 8.6, 11],
  ['T206', 'Cessna T206', 'LIGHT', 'light', 1, 'nose', 8.6, 11],
  ['C210', 'Cessna 210', 'LIGHT', 'light', 1, 'nose', 8.6, 11.2],
  ['T210', 'Cessna T210', 'LIGHT', 'light', 1, 'nose', 8.6, 11.2],
  ['P210', 'Cessna P210', 'LIGHT', 'light', 1, 'nose', 8.6, 11.2],
  ['C310', 'Cessna 310', 'LIGHT', 'light', 2, 'prop', 9.7, 11.3],
  ['C340', 'Cessna 340', 'LIGHT', 'light', 2, 'prop', 10.5, 11.6],
  ['C414', 'Cessna 414', 'LIGHT', 'light', 2, 'prop', 11.1, 13.5],
  ['C421', 'Cessna 421', 'LIGHT', 'light', 2, 'prop', 11.1, 12.5],
  ['P28A', 'Piper PA-28 Cherokee / Warrior / Archer', 'LIGHT', 'light', 1, 'nose', 7.3, 9.1],
  ['P28B', 'Piper PA-28-235 Cherokee', 'LIGHT', 'light', 1, 'nose', 7.3, 9.8],
  ['P28R', 'Piper PA-28R Arrow', 'LIGHT', 'light', 1, 'nose', 7.5, 10.8],
  ['P32R', 'Piper PA-32R Saratoga', 'LIGHT', 'light', 1, 'nose', 8.4, 11],
  ['PA32', 'Piper PA-32 Cherokee Six', 'LIGHT', 'light', 1, 'nose', 8.4, 10],
  ['PA24', 'Piper PA-24 Comanche', 'LIGHT', 'light', 1, 'nose', 7.6, 11],
  ['PA18', 'Piper PA-18 Super Cub', 'LIGHT', 'light', 1, 'nose', 6.9, 10.7],
  ['PA38', 'Piper PA-38 Tomahawk', 'LIGHT', 'light', 1, 'nose', 7, 10.4],
  ['PA30', 'Piper PA-30 Twin Comanche', 'LIGHT', 'light', 2, 'prop', 7.7, 11.2],
  ['PA44', 'Piper PA-44 Seminole', 'LIGHT', 'light', 2, 'prop', 8.4, 11.8],
  ['PA46', 'Piper PA-46 Malibu', 'LIGHT', 'light', 1, 'nose', 8.7, 13.1],
  ['SR20', 'Cirrus SR20', 'LIGHT', 'light', 1, 'nose', 7.9, 11.7],
  ['SR22', 'Cirrus SR22', 'LIGHT', 'light', 1, 'nose', 7.9, 11.7],
  ['S22T', 'Cirrus SR22T', 'LIGHT', 'light', 1, 'nose', 7.9, 11.7],
  ['DA40', 'Diamond DA40', 'LIGHT', 'light', 1, 'nose', 8.1, 11.9],
  ['DA42', 'Diamond DA42', 'LIGHT', 'light', 2, 'prop', 8.6, 13.4],
  ['DA62', 'Diamond DA62', 'LIGHT', 'light', 2, 'prop', 9.2, 14.6],
  ['BE19', 'Beechcraft Musketeer Sport', 'LIGHT', 'light', 1, 'nose', 7.7, 10],
  ['BE23', 'Beechcraft Musketeer', 'LIGHT', 'light', 1, 'nose', 7.7, 10],
  ['BE33', 'Beechcraft Debonair', 'LIGHT', 'light', 1, 'nose', 7.7, 10.2],
  ['BE35', 'Beechcraft Bonanza (V-tail)', 'LIGHT', 'light', 1, 'nose', 8, 10.2],
  ['BE36', 'Beechcraft Bonanza A36', 'LIGHT', 'light', 1, 'nose', 8.4, 10.2],
  ['BE55', 'Beechcraft Baron 55', 'LIGHT', 'light', 2, 'prop', 8.5, 11.5],
  ['BE58', 'Beechcraft Baron 58', 'LIGHT', 'light', 2, 'prop', 9.1, 11.5],
  ['BE60', 'Beechcraft Duke', 'LIGHT', 'light', 2, 'prop', 10.3, 12],
  ['BE65', 'Beechcraft Queen Air', 'LIGHT', 'light', 2, 'prop', 10.8, 15.3],
  ['BE76', 'Beechcraft Duchess', 'LIGHT', 'light', 2, 'prop', 8.9, 11.6],
  ['BE95', 'Beechcraft Travel Air', 'LIGHT', 'light', 2, 'prop', 7.9, 11.5],
  ['M20P', 'Mooney M20', 'LIGHT', 'light', 1, 'nose', 7.5, 11],
  ['AA5', 'Grumman AA-5', 'LIGHT', 'light', 1, 'nose', 6.7, 9.6],
  ['GA8', 'GippsAero GA8 Airvan', 'LIGHT', 'light', 1, 'nose', 8.9, 12.4],
  ['DHC2', 'De Havilland Canada Beaver', 'LIGHT', 'light', 1, 'nose', 9.2, 14.6],
  ['AC11', 'Rockwell Commander 112', 'LIGHT', 'light', 1, 'nose', 7.6, 10.9],
  ['ERCO', 'Ercoupe', 'LIGHT', 'light', 1, 'nose', 6.3, 9.1],
  ['RV4', "Van's RV-4", 'LIGHT', 'light', 1, 'nose', 6.2, 7],
  ['RV6', "Van's RV-6", 'LIGHT', 'light', 1, 'nose', 6.1, 7],
  ['RV7', "Van's RV-7", 'LIGHT', 'light', 1, 'nose', 6.2, 7.6],
  ['RV8', "Van's RV-8", 'LIGHT', 'light', 1, 'nose', 6.2, 7.3],
  ['RV9', "Van's RV-9", 'LIGHT', 'light', 1, 'nose', 6.3, 8.5],
  ['RV12', "Van's RV-12", 'LIGHT', 'light', 1, 'nose', 6.1, 8.2],
  ['T6', 'North American T-6 Texan', 'LIGHT', 'light', 1, 'nose', 8.8, 12.8],
  ['T28', 'North American T-28 Trojan', 'LIGHT', 'light', 1, 'nose', 10, 12.2],
  ['T34P', 'Beechcraft T-34 Mentor', 'LIGHT', 'light', 1, 'nose', 7.9, 10],
  ['G2CA', 'Guimbal Cabri G2', 'HELI', 'heli', 1, 'rotor', 6.3, 7.2],
  // Helicopters
  ['EC20', 'Eurocopter EC120', 'HELI', 'heli', 1, 'rotor', 11.5, 10],
  ['EC30', 'Airbus H130', 'HELI', 'heli', 1, 'rotor', 12.6, 10.7],
  ['EC35', 'Airbus H135', 'HELI', 'heli', 2, 'rotor', 12.2, 10.2],
  ['EC45', 'Airbus H145', 'HELI', 'heli', 2, 'rotor', 13.6, 11],
  ['AS50', 'Airbus AS350 Écureuil', 'HELI', 'heli', 1, 'rotor', 12.9, 10.7],
  ['AS65', 'Airbus AS365 Dauphin', 'HELI', 'heli', 2, 'rotor', 13.7, 11.9],
  ['A109', 'Leonardo AW109', 'HELI', 'heli', 2, 'rotor', 13, 11],
  ['A119', 'Leonardo AW119', 'HELI', 'heli', 1, 'rotor', 13, 10.8],
  ['A139', 'Leonardo AW139', 'HELI', 'heli', 2, 'rotor', 16.7, 13.8],
  ['B06', 'Bell 206', 'HELI', 'heli', 1, 'rotor', 11.8, 10.2],
  ['B407', 'Bell 407', 'HELI', 'heli', 1, 'rotor', 12.7, 10.7],
  ['B429', 'Bell 429', 'HELI', 'heli', 2, 'rotor', 13.1, 11],
  ['R22', 'Robinson R22', 'HELI', 'heli', 1, 'rotor', 8.8, 7.7],
  ['R44', 'Robinson R44', 'HELI', 'heli', 1, 'rotor', 11.7, 10.1],
  ['S76', 'Sikorsky S-76', 'HELI', 'heli', 2, 'rotor', 16, 13.4],
  ['H60', 'Sikorsky H-60 Black Hawk', 'HELI', 'heli', 2, 'rotor', 19.8, 16.4],
  ['UH1', 'Bell UH-1 Iroquois', 'HELI', 'heli', 1, 'rotor', 17.4, 14.6],
]

const FAMILIES: [id: string, name: string][] = [
  ['A320', 'Airbus A320 family'], ['B737', 'Boeing 737'], ['A220', 'Airbus A220'], ['CRJ', 'Bombardier CRJ'], ['EJET', 'Embraer E-Jet'],
  ['ERJ', 'Embraer ERJ'], ['DC9', 'MD-80 / 90 / 717'], ['FOKKER', 'Fokker'], ['B757', 'Boeing 757'], ['WIDE', 'Widebodies'],
  ['TPROP', 'Turboprops'], ['BIZ', 'Business jets'], ['LIGHT', 'Light aircraft'], ['HELI', 'Helicopters'],
]

const CATEGORY_GENERIC: ReadonlyMap<string, string> = new Map(Object.entries({
  A1: 'light', A2: 'bizjet', A3: 'narrowbody', A4: 'narrowbody', A5: 'widebody', A6: 'bizjet', A7: 'heli',
  B1: 'light', B4: 'light', C1: 'vehicle', C2: 'vehicle', C3: 'vehicle',
}))
// The shape for an ADS-B emitter category; undefined when the category says nothing about size.
export const genericOfCategory = (category: string | undefined): string | undefined => CATEGORY_GENERIC.get(category ?? '')

// `extra`: the `catalog` blocks of installed models. The built-in entry wins when both name a type, and the first of two
// models. A family nobody knows yet is added at the end, under the name the model gives it.
export const createCatalog = (extra: CatalogType[] = []): Catalog => {
  const types = new Map<string, CatalogType>()
  const families = new Map(FAMILIES.map(([id, name]): [string, TypeFamily] => [id, { id, name, types: [] }]))
  const add = (entry: CatalogType): void => {
    if (types.has(entry.type)) return
    types.set(entry.type, entry)
    let family = families.get(entry.family)
    if (!family) families.set(entry.family, family = { id: entry.family, name: entry.family, types: [] })
    family.types.push(entry.type)
  }
  for (const [type, name, family, generic, engines, layout, lengthM, spanM] of ROWS) add({ type, name, family, generic, engines, layout, lengthM, spanM })
  extra.forEach(add)
  return {
    types,
    families: [...families.values()],
    info: (typeCode, category) => {
      const type = typeCode?.trim().toUpperCase() ?? '', entry = types.get(type)
      if (entry) return { known: true, familyName: families.get(entry.family)!.name, ...entry }
      return { known: false, type, name: type || 'Unknown type', generic: genericOfCategory(category) ?? 'narrowbody' }
    },
  }
}
