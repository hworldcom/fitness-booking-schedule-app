import { Search } from "lucide-react";
import { COACH_DIRECTORY_QUERY_LIMIT } from "@/domain/coaches";
import { HomeMotion } from "./home-motion";

export function HomeStory() {
  return (
    <HomeMotion>
      <div className="movx-copy">
        <h1 id="home-discovery-title">
          Discover what’s next <span>in fitness &amp; wellness</span>
        </h1>
        <p>Book private training and find events near you.</p>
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
            placeholder="Coach or focus"
            maxLength={COACH_DIRECTORY_QUERY_LIMIT}
          />
          <button type="submit" className="movx-search">
            <Search size={20} aria-hidden="true" />
            Search
          </button>
        </form>
      </div>
    </HomeMotion>
  );
}
