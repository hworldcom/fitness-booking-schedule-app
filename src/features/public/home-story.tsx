import { MapPin, Search } from "lucide-react";
import { COACH_DIRECTORY_QUERY_LIMIT } from "@/domain/coaches";
import { HomeMotion } from "./home-motion";

export const homeDiscoveryDescription = "find trainings and events near you";
const homeSearchArea = "Berlin";

export function HomeStory() {
  return (
    <HomeMotion>
      <div className="movx-copy">
        <h1 id="home-discovery-title">
          Discover what’s next <span>in fitness &amp; wellness</span>
        </h1>
        <p>{homeDiscoveryDescription}</p>
        <form
          action="/explore/communities"
          method="get"
          className="movx-search-form"
          aria-label="Search coaches"
        >
          <input
            type="search"
            name="query"
            aria-label="Search coach or focus"
            aria-describedby="home-search-area"
            placeholder="Search Boxing, wellness ..."
            maxLength={COACH_DIRECTORY_QUERY_LIMIT}
          />
          <span id="home-search-area" className="movx-search-area">
            <MapPin size={17} aria-hidden="true" />
            <span className="sr-only">Search area </span>
            {homeSearchArea}
          </span>
          <input type="hidden" name="area" value={homeSearchArea} />
          <button type="submit" className="movx-search">
            <Search size={20} aria-hidden="true" />
            Search
          </button>
        </form>
      </div>
    </HomeMotion>
  );
}
